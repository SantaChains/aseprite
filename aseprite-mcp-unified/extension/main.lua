-- aseprite-mcp-unified live bridge (thin eval shell).
-- Connects Aseprite to the unified MCP server. Menu: File > MCP Unified Bridge...
-- Auto-connects on startup once a token is saved; closing the dialog keeps the bridge alive.
-- Eval model: the server sends its own generated Lua via the internal `_eval`
-- op (single source with the batch backend); this shell only handles auth,
-- dispatch, sprite guard, watch snapshots and backups.
-- Auth handshake, dialog and sha256.lua ported from sloplink/aseprite-mcp (MIT).

package.loaded.sha256 = nil
local S = require "sha256"

local PROTOCOL = 2
local DEFAULT_PORT = 9123
local VERSION = "0.2.1"
local MAX_WATCH = 16 * 1024 * 1024  -- watched pixels over all frames
local MAX_READ = 16384              -- max changed cells listed by _changes
-- Use main.lua's real file path as chunk name for _eval scripts so Lua file/socket
-- permissions resolve to THIS script (trusted bridge dir / script_access SHA1).
local SELF_PATH = (debug.getinfo(1, "S").source or ""):gsub("^@", "")

local pc = app.pixelColor
local prefs          -- plugin.preferences (persisted between sessions)
local dlg            -- bridge window
local ws             -- current WebSocket
local authed = false
local pollTimer, reloadTimer
local currentTargetPort, lastConnectClock = nil, 0
local deniedFor = {}   -- B18: port -> token that the server rejected with "denied"
local manualPaused = false -- user pressed Disconnect: do not auto-reconnect until Connect/token edit
local serverNonce, clientNonce
local backupDir      -- sent by the server in "welcome"
local statusText = "Not connected"
local watch          -- per-sprite flattened snapshot table; MUST be local (never leak to _G)

if _VERSION == "Lua 5.3" then
  math.randomseed(os.time() ~ math.floor(os.clock() * 1000000))
end

local function randomHex(bytes)
  local t = {}
  for i = 1, bytes do t[i] = string.format("%02x", math.random(0, 255)) end
  return table.concat(t)
end

local function trim(s)
  return (tostring(s or ""):gsub("^%s+", ""):gsub("%s+$", ""))
end

-- Dynamic label text never resizes the window reliably (Dialog:modify does
-- not re-layout), so the layout reserves width via the static hint rows in
-- buildDialog and every dynamic status is clamped below that width.
-- Budget: "Status: " (8) + 28 chars = 36 < the widest static hint row.
local STATUS_MAX = 28

local function clampStatus(s)
  s = tostring(s or "")
  if #s <= STATUS_MAX then return s end
  -- Byte-budget cut on a UTF-8 codepoint boundary: byte-based sub() would split
  -- a multibyte char and leave a dangling partial sequence on the dialog.
  local budget = STATUS_MAX - 1
  if utf8 then
    local out, used = {}, 0
    for _, code in utf8.codes(s) do
      local ch = utf8.char(code)
      if used + #ch > budget then break end
      out[#out + 1] = ch
      used = used + #ch
    end
    if used > 0 then return table.concat(out) .. "…" end
  end
  return s:sub(1, budget) .. "…"
end

local function setStatus(text)
  statusText = clampStatus(text)
  if dlg then pcall(function() dlg:modify{ id = "status", text = "Status: " .. statusText } end) end
end

local function send(sock, tbl)
  -- Guarded here (not per call site): the socket can die between onReceive's
  -- guards and a send — e.g. the client drops mid-handshake inside handleAuth —
  -- and a raw sendText error unwinding into an Aseprite callback is undefined
  -- host behavior. Silent best-effort is correct: failure is handled by the
  -- connection loop noticing the dead socket.
  pcall(function() sock:sendText(json.encode(tbl)) end)
end

local function disconnect()
  authed = false
  if ws then
    local old = ws
    ws = nil
    pcall(function() old:close() end)
  end
end

-- "…/main.lua:112: message" -> "message"
local function cleanError(e)
  return (tostring(e):gsub("^[^\n]-%.lua:%d+: ", ""))
end

-- Aseprite's json.decode returns userdata whose numbers are all floats;
-- convert to plain tables with integers (same fix as the batch worker).
local function fromJson(v, depth)
  depth = depth or 0
  local t = type(v)
  if t == "number" then
    if v == math.floor(v) and v >= math.mininteger and v <= math.maxinteger then return math.floor(v) end
    return v
  end
  if (t == "table" or t == "userdata") and depth < 8 then
    local o = {}
    if v[1] ~= nil then
      for i = 1, #v do o[i] = fromJson(v[i], depth + 1) end
    else
      for k, val in pairs(v) do o[k] = fromJson(val, depth + 1) end
    end
    return o
  end
  return v
end

-- ---------------------------------------------------------------------------
-- Sprite identity: short per-open-sprite id so the server notices tab switches.
-- ---------------------------------------------------------------------------
-- Stateless id from doc::ObjectId (`sprite.id`, sprite_class.cpp:1123).
-- Never key a Lua table by sprite/layer userdata: push_docobj allocates a
-- fresh userdata holding only ObjectId on every access (docobj.h:21-26), and
-- table hash lookup ignores Sprite.__eq (which compares id()). A userdata-keyed
-- cache misses on every call and leaks new ids for the same sprite.
local function idOf(sprite)
  return "s" .. tostring(sprite.id)
end

local function spriteName(sprite)
  local f = sprite.filename
  if f and f ~= "" then return app.fs.fileName(f) end
  return "Sprite"
end

-- Guard: refuse to run when the artist switched to another tab.
local function checkExpect(expect)
  if not expect then return end
  local s = app.sprite
  if not s then
    error("ACTIVE_SPRITE_CHANGED: No sprite is active in Aseprite (expected " .. expect .. "). Nothing was changed.", 0)
  end
  if idOf(s) ~= expect then
    error("ACTIVE_SPRITE_CHANGED: The artist switched sprites (now " .. idOf(s) .. " '" ..
      spriteName(s) .. "', expected " .. expect .. "). Nothing was changed.", 0)
  end
end

-- ---------------------------------------------------------------------------
-- Watch: flattened snapshots used by the changes tool (artist edits only).
-- ---------------------------------------------------------------------------
local function flatten(sprite, fn)
  local img = Image(sprite.width, sprite.height, ColorMode.RGB)
  img:drawSprite(sprite, fn)
  return img
end

local function snapshotAll(sprite)
  if sprite.width * sprite.height * #sprite.frames > MAX_WATCH then
    error("Sprite too large to watch (" .. sprite.width .. "x" .. sprite.height .. ", " .. #sprite.frames .. " frames).", 0)
  end
  local frames = {}
  for i = 1, #sprite.frames do frames[i] = flatten(sprite, i) end
  watch = { sprite = sprite, frames = frames }
end

local function doChanges(a)
  local sprite = app.sprite
  if not sprite then error("No sprite is active in Aseprite.", 0) end
  if a.reset or not watch or watch.sprite ~= sprite then
    snapshotAll(sprite)
    return { watching = true, frames = #sprite.frames, spriteId = idOf(sprite), name = spriteName(sprite) }
  end
  local fn = a.frame or 1
  -- Reject non-integer frames before indexing watch.frames (1.5 would miss and
  -- fall into the misleading "canvas size changed" branch below).
  if type(fn) ~= "number" or fn ~= math.tointeger(fn) or fn < 1 or fn > #sprite.frames then
    error("Frame out of range: " .. tostring(fn), 0)
  end
  fn = math.tointeger(fn)
  local old, note = watch.frames[fn], nil
  if #watch.frames ~= #sprite.frames then
    note = "frame count changed: " .. #watch.frames .. " -> " .. #sprite.frames
  end
  local cur = flatten(sprite, fn)
  if not old or old.width ~= cur.width or old.height ~= cur.height then
    if not a.peek then snapshotAll(sprite) end
    return { frame = fn, changed = -1, note = note or "canvas size changed; read the sprite again" }
  end
  local x0, y0, x1, y1, count = math.huge, math.huge, -1, -1, 0
  for y = 0, cur.height - 1 do
    for x = 0, cur.width - 1 do
      local cv, ov = cur:getPixel(x, y), old:getPixel(x, y)
      -- Fully transparent pixels compare equal regardless of hidden RGB bytes.
      local same = (cv == ov) or (pc.rgbaA(cv) == 0 and pc.rgbaA(ov) == 0)
      if not same then
        count = count + 1
        if x < x0 then x0 = x end
        if x > x1 then x1 = x end
        if y < y0 then y0 = y end
        if y > y1 then y1 = y end
      end
    end
  end
  local out = { frame = fn, changed = count, note = note }
  if count > 0 then
    out.x, out.y, out.width, out.height = x0, y0, x1 - x0 + 1, y1 - y0 + 1
    if out.width * out.height > MAX_READ then
      -- Append instead of overwrite: a frame-count note from above must survive.
      local big = "changed region too large to list; use read_pixels with x, y, width, height"
      out.note = note and (note .. "; " .. big) or big
    else
      local fmt, rows = string.format, {}
      for y = y0, y1 do
        local parts = {}
        for x = x0, x1 do
          local v, ov = cur:getPixel(x, y), old:getPixel(x, y)
          if v == ov or (pc.rgbaA(v) == 0 and pc.rgbaA(ov) == 0) then
            parts[#parts + 1] = "........"
          else
            parts[#parts + 1] = fmt("%02x%02x%02x%02x", pc.rgbaR(v), pc.rgbaG(v), pc.rgbaB(v), pc.rgbaA(v))
          end
        end
        rows[#rows + 1] = table.concat(parts)
      end
      out.rows = rows
    end
  end
  if not a.peek then snapshotAll(sprite) end
  return out
end

-- ---------------------------------------------------------------------------
-- Internal ops (server-generated; `_` prefix, never exposed as user commands)
-- ---------------------------------------------------------------------------
local OPS = {}

-- >>> PRINT-OUTPUT BUDGET (pure Lua; extracted verbatim by test/unit/bridge-truncation.test.ts) >>>
-- Reply bound for `_eval` printed output. The server's WebSocket maxPayload
-- is 8 MiB and it counts JSON-ENCODED bytes; raw Lua string length is not a
-- safe proxy: Aseprite's json library expands control bytes to \u00XX
-- (6 bytes), escapes quote/backslash to 2 bytes, and adds `", "` separators.
-- We therefore budget a conservative encoded upper bound with headroom.
local PRINT_BUDGET_BYTES = 5 * 1024 * 1024
local PRINT_TRUNCATED_MARKER = "__MCP_PRINTED_TRUNCATED__"
local PRINT_CLAMP_SUFFIX = " ...[line clamped]"
local PRINT_CLAMP_MIN_BYTES = 8

-- Conservative encoded size of one line (quoted string + ", " separator).
-- Printable ASCII costs 1 byte; `"` and `\\` cost 2; every other byte
-- (controls, NUL, DEL, non-ASCII) is budgeted at 6 bytes (\u00XX).
local function jsonLineCost(s)
  local n = #s
  if n > 0 and not s:find("[^ -~]") and not s:find('["\\]') then return n + 4 end
  local _, special = s:gsub("[%z\1-\31\127-\255]", "")
  local _, escaped = s:gsub('["\\]', "")
  return n + 5 * special + escaped + 4
end

-- Cut s to the longest prefix whose encoded cost plus suffix fits maxCost.
-- Cuts on a UTF-8 boundary so a multibyte sequence is never split.
local function clampForJsonBudget(s, maxCost, suffix)
  local room = maxCost - jsonLineCost(suffix)
  if room < 0 then return "" end
  local n = #s
  if n > room then n = room end -- encoded cost is never below raw length
  while n > 0 do
    local cost = jsonLineCost(s:sub(1, n)) - 4 -- prefix content cost
    if cost <= room then break end
    local smaller = math.floor(n * room / cost)
    if smaller >= n then smaller = n - 1 end
    n = smaller
  end
  if n < #s then
    while n > 0 do
      local b = s:byte(n + 1)
      if b >= 0x80 and b <= 0xBF then n = n - 1 else break end
    end
  end
  return s:sub(1, n) .. suffix
end

-- Return `lines` unchanged when it fits; otherwise keep the TAIL (the
-- ok_result marker line is printed last, so dropping the tail would turn a
-- real result into an empty-success), clamp a line that cannot fit whole, and
-- prepend a truncation marker when leading lines were dropped.
local function boundPrintedLines(lines, budget)
  budget = budget or PRINT_BUDGET_BYTES
  local count = #lines
  if count == 0 then return lines end
  local raw = 0
  for i = 1, count do raw = raw + #lines[i] end
  -- Worst-case encoded size still fits: pass through byte-for-byte, no scan.
  if 6 * raw + 4 * count + 32 <= budget then return lines end
  local markerCost = jsonLineCost(PRINT_TRUNCATED_MARKER)
  local lineBudget = budget - markerCost - 32 -- outer JSON envelope reserve
  local suffixCost = jsonLineCost(PRINT_CLAMP_SUFFIX)
  local keptRev, used = {}, 0
  local changed, needsMarker = false, false
  for i = count, 1, -1 do
    local line = lines[i]
    local cost = jsonLineCost(line)
    local remaining = lineBudget - used
    if cost <= remaining then
      keptRev[#keptRev + 1] = line
      used = used + cost
    else
      changed = true
      local clamped = false
      if remaining >= suffixCost + PRINT_CLAMP_MIN_BYTES then
        keptRev[#keptRev + 1] = clampForJsonBudget(line, remaining, PRINT_CLAMP_SUFFIX)
        clamped = true
      end
      needsMarker = (i > 1) or not clamped
      break
    end
  end
  if not changed then return lines end
  local out = {}
  if needsMarker then out[1] = PRINT_TRUNCATED_MARKER end
  for k = #keptRev, 1, -1 do out[#out + 1] = keptRev[k] end
  return out
end
-- <<< PRINT-OUTPUT BUDGET <<<

function OPS._info()
  local s = app.sprite
  local out = { version = tostring(app.version), extension = VERSION }
  if s then
    out.spriteId, out.name = idOf(s), spriteName(s)
    out.width, out.height, out.frames = s.width, s.height, #s.frames
    out.filename = s.filename ~= "" and s.filename or nil
  end
  return out
end

function OPS._eval(a)
  if a.lua and prefs.allowLua ~= true then
    error("run_lua is disabled. Enable 'Allow arbitrary Lua code' in the MCP Bridge window in Aseprite.", 0)
  end
  checkExpect(a.expect)
  if type(a.code) ~= "string" then error("_eval needs a code string", 0) end
  local chunk, loadErr = load(a.code, "@" .. SELF_PATH, "t")
  if not chunk then error("Syntax error: " .. tostring(loadErr), 0) end
  SAVE_FILE = false -- live never re-saves the file: keeps undo history intact
  local printed = {}
  local oldPrint = print
  print = function(...)
    local parts = {}
    for i = 1, select("#", ...) do parts[i] = tostring((select(i, ...))) end
    printed[#printed + 1] = table.concat(parts, "\t")
  end
  -- No transaction wrapper on purpose: app.transaction swallows undo records
  -- for in-place pixel edits (verified on 1.3.18); outside one, every script
  -- modification is undoable and history works as expected.
  local prevActive = app.activeSprite
  local function errHandler(err)
    local msg = tostring(err)
    local tb = debug.traceback("", 2)
    local ln = tonumber(msg:match("^.-:(%d+):"))
    if ln and type(a.bodyStartLine) == "number" and ln >= a.bodyStartLine then
      local bodyLine = ln - a.bodyStartLine + 1
      msg = msg:gsub("^.-:%d+:%s*", "", 1)
      msg = string.format("mcp body line %d: %s", bodyLine, msg)
    end
    return msg .. "\n" .. tb
  end
  local ok, e = xpcall(chunk, errHandler)
  print = oldPrint
  if a.preserveActive then
    -- Read-only tools may open/activate a file via luaOpen; put the artist's
    -- original tab back before reporting the active sprite (also on error).
    local stillOpen = false
    if prevActive then
      for _, s in ipairs(app.sprites) do if s == prevActive then stillOpen = true break end end
    end
    if stillOpen and app.activeSprite ~= prevActive then
      pcall(function() app.activeSprite = prevActive end)
    end
  end
  if not ok then error(e, 0) end
  -- Bound the reply payload (U36): the server's WebSocket maxPayload is 8 MiB
  -- of JSON-encoded bytes; boundPrintedLines keeps the tail so ok_result's marker
  -- line survives, clamps runaway lines, and passes fitting output unchanged.
  printed = boundPrintedLines(printed)
  local cur = app.sprite
  return {
    lines = printed,
    -- Empty string = explicitly no active sprite; omitted field only happens
    -- on older bridges (server then falls back to substring heuristics).
    activeSpriteId = cur and idOf(cur) or "",
    activeSpriteName = cur and spriteName(cur) or "",
  }
end

function OPS._backup(a)
  local s = app.sprite
  if a.spriteId ~= nil then
    for _, cand in ipairs(app.sprites) do
      if idOf(cand) == tostring(a.spriteId) then s = cand break end
    end
  end
  if not s then error("No sprite is active in Aseprite.", 0) end
  if type(a.path) ~= "string" or not a.path:lower():match("%.aseprite$") then
    error("backup path must end in .aseprite", 0)
  end
  -- Backup THAT sprite specifically (saveCopyAs never renames s.filename) and
  -- restore the user's active tab so focus guards are not disturbed.
  local prev = app.activeSprite
  local ok, err = pcall(function() s:saveCopyAs(a.path) end)
  if prev and app.activeSprite ~= prev then pcall(function() app.activeSprite = prev end) end
  if not ok then error(tostring(err), 0) end
  if not app.fs.isFile(a.path) then
    error("backup saveCopyAs did not produce a file: " .. a.path, 0)
  end
  return { saved = a.path, name = spriteName(s), spriteId = idOf(s) }
end

-- Hot reload this bridge in-place (game-fx C++ app.reloadExtension). Reply is
-- sent by handleCommand before the 0.3s one-shot Timer fires exit()->init().
function OPS._reload(_a)
  if type(app.reloadExtension) ~= "function" then
    error("app.reloadExtension is not available in this Aseprite build (restart Aseprite once to apply bridge updates)", 0)
  end
  if reloadTimer then pcall(function() reloadTimer:stop() end) end
  -- Aseprite Timer ontick is invoked with ZERO arguments (timer_class.cpp lua_pcall(L, 0, 0, 0)).
  -- Capture the timer via upvalue so we can actually stop the one-shot timer.
  reloadTimer = Timer{
    interval = 0.3,
    ontick = function()
      local rt = reloadTimer
      reloadTimer = nil
      if rt then pcall(function() rt:stop() end) end
      pcall(function() app.reloadExtension("aseprite-mcp-unified-bridge") end)
    end,
  }
  reloadTimer:start()
  return { reloading = true, version = VERSION }
end

OPS._changes = doChanges

-- ---------------------------------------------------------------------------
-- Auth + dispatch (protocol 2, ported from sloplink plugin.lua)
-- ---------------------------------------------------------------------------
local function handleAuth(sock, msg, token)
  if msg.type == "challenge" then
    if msg.v ~= PROTOCOL then
      setStatus("Protocol mismatch - update")
      disconnect()
      return
    end
    if type(msg.nonce) ~= "string" or #msg.nonce < 16 or #msg.nonce > 128 then return end
    serverNonce = msg.nonce
    clientNonce = randomHex(16)
    send(sock, {
      type = "hello",
      v = PROTOCOL,
      nonce = clientNonce,
      mac = S.hmacHex(token, "client|" .. serverNonce .. "|" .. clientNonce),
      version = tostring(app.version),
      extension = VERSION,
    })
    setStatus("Authenticating ...")

  elseif msg.type == "welcome" then
    if not (serverNonce and clientNonce) then return end
    local expected = S.hmacHex(token, "server|" .. clientNonce .. "|" .. serverNonce)
    if S.equals(msg.mac, expected) then
      authed = true
      deniedFor[currentTargetPort] = nil
      backupDir = type(msg.autosave) == "string" and msg.autosave or nil
      setStatus("Connected - keep open")
    else
      setStatus("Server auth failed")
      disconnect()
    end

  elseif msg.type == "denied" then
    -- B18: remember the exact (port, token) pair that failed so the 3s poll timer
    -- does not loop forever producing rejected handshakes and TIME_WAIT sockets.
    -- Re-pasting a different token in the dialog clears this automatically.
    deniedFor[currentTargetPort] = trim(prefs.token)
    setStatus("Auth failed: wrong token")
    disconnect()
  end
end

local function handleCommand(sock, msg)
  local name = msg.cmd
  local op = (type(name) == "string" and name:sub(1, 1) == "_") and OPS[name] or nil
  local reply
  if not op then
    reply = { id = msg.id, ok = false, error = "Unknown command: " .. tostring(name) }
  else
    local args = fromJson(msg.args or {})
    local ok, res = pcall(function() return op(args) end)
    if ok then
      reply = { id = msg.id, ok = true, result = res or {} }
    else
      reply = { id = msg.id, ok = false, error = cleanError(res) }
    end
    if name == "_eval" and args.mutating and watch and app.sprite then
      pcall(snapshotAll, app.sprite)
    end
    pcall(function() app.refresh() end)
  end
  local okSend, err = pcall(send, sock, reply)
  if not okSend then
    pcall(send, sock, { id = msg.id, ok = false, error = "Could not encode reply: " .. tostring(err) })
  end
end

local function connect(overridePort)
  disconnect()
  local token = trim(prefs.token)
  if #token < 16 then
    setStatus("Paste the token first")
    return
  end
  local port = math.floor(tonumber(overridePort or prefs.port) or DEFAULT_PORT)
  currentTargetPort = port
  -- os.clock() tracks CPU time on some platforms (idle GUI barely advances it); throttle on wall time.
  lastConnectClock = os.time()

  local sock
  local function onReceive(mt, data, err)
    if sock == nil or sock ~= ws then return end -- stale socket
    if mt == WebSocketMessageType.OPEN then
      authed = false
      serverNonce, clientNonce = nil, nil
      setStatus("Authenticating ...")
    elseif mt == WebSocketMessageType.CLOSE then
      authed = false
      if deniedFor[port] == trim(prefs.token) then
        setStatus("Auth failed: wrong token")
      else
        setStatus("Waiting for server on " .. port)
      end
    elseif mt == WebSocketMessageType.ERROR then
      setStatus("Error: " .. tostring(err))
    elseif mt == WebSocketMessageType.TEXT then
      local ok, msg = pcall(json.decode, data)
      if not ok or (type(msg) ~= "table" and type(msg) ~= "userdata") then return end
      if authed then
        if msg.cmd then handleCommand(sock, msg) end
      else
        handleAuth(sock, msg, token)
      end
    end
  end

  sock = WebSocket{
    url = "http://127.0.0.1:" .. port,
    onreceive = onReceive,
    deflate = false,
    minreconnectwait = 1,
    maxreconnectwait = 5,
  }
  ws = sock
  setStatus("Connecting on port " .. port)
  sock:connect()
end

-- ---------------------------------------------------------------------------
-- Local endpoint discovery (C2): servers register <dir>/<pid>.json without token;
-- bridge fails over across servers and honours the `preferred` port file.
-- Never kicks a healthy link merely because another endpoint file appeared.
-- ---------------------------------------------------------------------------
local function discoveryDir()
  local override = os.getenv("ASEPRITE_MCP_REGISTRY_DIR")
  if override and override ~= "" then return override end
  local home = os.getenv("USERPROFILE") or os.getenv("HOME")
  if not home or home == "" then return nil end
  return app.fs.joinPath(app.fs.joinPath(home, ".aseprite-mcp-unified"), "endpoints")
end

local function preferredFilePath()
  local dir = discoveryDir()
  return dir and app.fs.joinPath(app.fs.joinPath(dir, ".."), "preferred") or nil
end

local function readSmallFile(path, maxBytes)
  local okS, size = pcall(function() return app.fs.fileSize(path) end)
  if not okS or type(size) ~= "number" or size <= 0 or size > maxBytes then return nil end
  -- Wrap in a Lua closure: passing io.open directly to pcall() puts the C frame
  -- `pcall` on top of the stack, making Aseprite's security check see script "=[C]".
  local okF, f = pcall(function() return io.open(path, "r") end)
  if not okF or not f then return nil end
  local content = f:read("*a")
  pcall(function() f:close() end)
  return content
end

local function scanEndpoints()
  local dir = discoveryDir()
  if not dir then return {} end
  local okL, files = pcall(function() return app.fs.listFiles(dir) end)
  if not okL or type(files) ~= "table" then return {} end
  local out = {}
  local nowSec = os.time()
  for _, name in ipairs(files) do
    if type(name) == "string" and name:match("%.json$") then
      local text = readSmallFile(app.fs.joinPath(dir, name), 8192)
      if text then
        local okD, ep = pcall(json.decode, text)
        if okD and (type(ep) == "table" or type(ep) == "userdata") and type(ep.port) == "number" then
          local port = math.floor(ep.port)
          local hb = tonumber(ep.heartbeatAt) or 0
          local age = nowSec - (hb / 1000)
          if port >= 1024 and port <= 65535 and age < 45 and age > -60 then
            out[#out + 1] = { port = port, heartbeatAt = hb }
          end
        end
      end
    end
  end
  return out
end

local function readPreferredPort()
  local pf = preferredFilePath()
  if not pf then return "auto" end
  local text = readSmallFile(pf, 128)
  if not text then return "auto" end
  text = trim(text)
  if text == "" or text == "auto" then return "auto" end
  local n = math.floor(tonumber(text) or 0)
  if n >= 1024 and n <= 65535 then return n end
  return "auto"
end

local function chooseAndConnect(force)
  if force then deniedFor = {} end
  if manualPaused and not force then return end
  local curToken = trim(prefs.token)
  local function isDenied(p) return p ~= nil and deniedFor[p] == curToken end

  local fixed = prefs.pinPort == true or prefs.autoDiscover == false
  if fixed then
    if isDenied(prefs.port) and not force then setStatus("Auth failed: wrong token"); return end
    if force or not authed then connect(prefs.port) end
    return
  end
  local nowClock = os.time()
  if not force and (nowClock - lastConnectClock) < 4 then return end

  local preferred = readPreferredPort()
  local allEps = scanEndpoints()
  local eps, hasPort = {}, {}
  for _, e in ipairs(allEps) do
    if not isDenied(e.port) then
      eps[#eps + 1] = e
      hasPort[e.port] = true
    end
  end

  -- Explicit preferred switch while connected (only if target port is alive).
  if authed and currentTargetPort and type(preferred) == "number"
     and preferred ~= currentTargetPort and hasPort[preferred] then
    connect(preferred)
    return
  end
  if authed then return end

  local pick
  if type(preferred) == "number" and hasPort[preferred] then
    pick = preferred
  elseif hasPort[DEFAULT_PORT] then
    pick = DEFAULT_PORT
  elseif #eps > 0 then
    local best = eps[1]
    for _, e in ipairs(eps) do if e.heartbeatAt > best.heartbeatAt then best = e end end
    pick = best.port
  else
    pick = prefs.port or DEFAULT_PORT
  end
  if isDenied(pick) then
    setStatus("Auth failed: wrong token")
    return
  end
  connect(pick)
end

-- Backup copies made by the server, newest first; picking one opens it
local function showBackups()
  if not backupDir then
    app.alert("No backup folder yet: connect to the server first (or autosave is off).")
    return
  end
  local entries = {}
  for _, d in ipairs(app.fs.listFiles(backupDir)) do
    local dp = app.fs.joinPath(backupDir, d)
    if app.fs.isDirectory(dp) then
      for _, f in ipairs(app.fs.listFiles(dp)) do
        -- Server-written files only (mirrors live.ts BACKUP_FILE: timestamped,
        -- optional -seq suffix). Foreign *.aseprite dropped into the autosave
        -- folder are invisible to the server's list/prune and would show up
        -- here as entries the server can never manage.
        if f:match("^%d%d%d%d%-%d%d%-%d%d%-%d+%-?%d*%.aseprite$") then
          local stamp = f:gsub("%.aseprite$", "")
          entries[#entries + 1] = { label = d .. "  -  " .. stamp, path = app.fs.joinPath(dp, f), key = stamp }
        end
      end
    end
  end
  if #entries == 0 then
    app.alert("No backup copies in " .. backupDir)
    return
  end
  table.sort(entries, function(a, b) return a.key > b.key end)
  local options = {}
  for i = 1, math.min(#entries, 40) do options[i] = entries[i].label end
  local bd = Dialog{ title = "Backups (newest first)" }
  bd:combobox{ id = "pick", options = options, option = options[1] }
  bd:label{ text = backupDir }
  bd:button{ text = "Open", focus = true, onclick = function()
    for _, e in ipairs(entries) do
      if e.label == bd.data.pick then app.open(e.path); break end
    end
    bd:close()
  end }
  bd:button{ text = "Cancel", onclick = function() bd:close() end }
  bd:show{ wait = false }
end

local function buildDialog()
  -- Layout contract: the two static hint rows fix the window's minimum width;
  -- every dynamic status is clamped to STATUS_MAX so Dialog:modify can never
  -- overflow it (modify does not reliably re-layout the window).
  dlg = Dialog{
    title = "MCP Unified Bridge",
    onclose = function()
      -- Closing the dialog must NOT drop the bridge: init() connects at startup
      -- and users expect the connection to live independently of this window.
      dlg = nil
    end,
  }
  dlg:label{ id = "status", text = "Status: " .. statusText }
  dlg:label{ text = "Token from: aseprite-mcp-unified token" }
  dlg:label{ text = "Safe to close: bridge stays connected." }
  dlg:separator{ text = "Settings" }
  dlg:entry{
    id = "token", label = "Token", text = prefs.token or "",
    onchange = function()
      prefs.token = trim(dlg.data.token)
      manualPaused = false
      deniedFor = {}
      chooseAndConnect(true)
    end,
  }
  dlg:number{
    id = "port", label = "Port", text = tostring(prefs.port or DEFAULT_PORT), decimals = 0,
    onchange = function()
      prefs.port = math.floor(tonumber(dlg.data.port) or DEFAULT_PORT)
      manualPaused = false
      deniedFor = {}
    end,
  }
  dlg:check{
    id = "allowLua", text = "Allow arbitrary Lua",
    selected = prefs.allowLua == true,
    onclick = function() prefs.allowLua = dlg.data.allowLua == true end,
  }
  dlg:label{ text = "(needed only for the run_lua tool)" }
  dlg:separator{}
  dlg:button{ text = "Connect", focus = true, onclick = function()
    manualPaused = false
    deniedFor = {}
    connect()
  end }
  dlg:button{ text = "Disconnect", onclick = function()
    manualPaused = true
    disconnect()
    setStatus("Not connected")
  end }
  dlg:button{ text = "Backups...", onclick = showBackups }
  dlg:button{ text = "Close", onclick = function() dlg:close() end }
  dlg:show{ wait = false }
end

local function showDialog()
  if dlg then return end
  buildDialog()
  -- Only dial when not already connected: re-opening the window must not drop a healthy link.
  if not authed and not ws and not manualPaused and #trim(prefs.token) >= 16 then
    chooseAndConnect(true)
  end
end

function init(plugin)
  prefs = plugin.preferences
  if prefs.port == nil then prefs.port = DEFAULT_PORT end
  if prefs.allowLua == nil then prefs.allowLua = false end

  plugin:newCommand{
    id = "McpUnifiedBridge",
    title = "MCP Unified Bridge...",
    group = "file_scripts",
    onclick = showDialog,
  }

  -- Auto-connect on startup when a saved token exists (persisted in __pref.lua).
  -- The WebSocket retries with backoff on one port; pollTimer handles cross-port
  -- failover/preferred handoff without disturbing healthy links.
  if #trim(prefs.token) >= 16 then
    local ok, err = pcall(function() chooseAndConnect(true) end)
    if not ok then setStatus("Auto-connect failed: " .. tostring(err)) end
  end
  pollTimer = Timer{
    interval = 3,
    ontick = function() pcall(chooseAndConnect, false) end,
  }
  pollTimer:start()
end

function exit()
  if pollTimer then pcall(function() pollTimer:stop() end) pollTimer = nil end
  if reloadTimer then pcall(function() reloadTimer:stop() end) reloadTimer = nil end
  disconnect()
  if dlg then
    local d = dlg
    dlg = nil
    pcall(function() d:close() end)
  end
end
