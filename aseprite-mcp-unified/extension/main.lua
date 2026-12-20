-- aseprite-mcp-unified live bridge (thin eval shell).
-- Connects Aseprite to the unified MCP server. Menu: File > MCP Bridge...
-- Eval model: the server sends its own generated Lua via the internal `_eval`
-- op (single source with the batch backend); this shell only handles auth,
-- dispatch, sprite guard, watch snapshots and backups.
-- Auth handshake, dialog and sha256.lua ported from sloplink/aseprite-mcp (MIT).

package.loaded.sha256 = nil
local S = require "sha256"

local PROTOCOL = 2
local DEFAULT_PORT = 9123
local VERSION = "0.1.0"
local MAX_WATCH = 16 * 1024 * 1024  -- watched pixels over all frames
local MAX_READ = 16384              -- max changed cells listed by _changes

local pc = app.pixelColor
local prefs          -- plugin.preferences (persisted between sessions)
local dlg            -- bridge window
local ws             -- current WebSocket
local authed = false
local serverNonce, clientNonce
local backupDir      -- sent by the server in "welcome"
local statusText = "Not connected"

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
  return s:sub(1, STATUS_MAX - 1) .. "…"
end

local function setStatus(text)
  statusText = clampStatus(text)
  if dlg then pcall(function() dlg:modify{ id = "status", text = "Status: " .. statusText } end) end
end

local function send(sock, tbl)
  sock:sendText(json.encode(tbl))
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
local known, nextId = {}, 1
local function idOf(sprite)
  for i = #known, 1, -1 do
    local k = known[i]
    local ok, same = pcall(function() return k.sprite == sprite end)
    if ok and same then return k.id end
  end
  local id = "s" .. nextId
  nextId = nextId + 1
  known[#known + 1] = { sprite = sprite, id = id }
  return id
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
  if fn < 1 or fn > #sprite.frames then error("Frame out of range: " .. tostring(fn), 0) end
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
      if cur:getPixel(x, y) ~= old:getPixel(x, y) then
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
      out.note = "changed region too large to list; use read_pixels with rect"
    else
      local fmt, rows = string.format, {}
      for y = y0, y1 do
        local parts = {}
        for x = x0, x1 do
          local v = cur:getPixel(x, y)
          if v == old:getPixel(x, y) then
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

function OPS._info(a)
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
  local chunk, err = load(a.code, "=op", "t")
  if not chunk then error("Syntax error: " .. tostring(err), 0) end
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
  local ok, e = pcall(chunk)
  print = oldPrint
  if not ok then error(e, 0) end
  return { lines = printed }
end

function OPS._backup(a)
  local s = app.sprite
  if not s then error("No sprite is active in Aseprite.", 0) end
  if type(a.path) ~= "string" or not a.path:lower():match("%.aseprite$") then
    error("backup path must end in .aseprite", 0)
  end
  app.command.SaveFileCopyAs{ ui = false, filename = a.path }
  return { saved = a.path, name = spriteName(s), spriteId = idOf(s) }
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
      backupDir = type(msg.autosave) == "string" and msg.autosave or nil
      setStatus("Connected - keep open")
    else
      setStatus("Server auth failed")
      disconnect()
    end

  elseif msg.type == "denied" then
    setStatus("Token rejected")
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

local function connect()
  disconnect()
  local token = trim(prefs.token)
  if #token < 16 then
    setStatus("Paste the token first")
    return
  end
  local port = math.floor(tonumber(prefs.port) or DEFAULT_PORT)

  local sock
  local function onReceive(mt, data, err)
    if sock == nil or sock ~= ws then return end -- stale socket
    if mt == WebSocketMessageType.OPEN then
      authed = false
      serverNonce, clientNonce = nil, nil
      setStatus("Authenticating ...")
    elseif mt == WebSocketMessageType.CLOSE then
      authed = false
      setStatus("Waiting for server on " .. port)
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
        if f:match("%.aseprite$") then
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
      disconnect()
      dlg = nil
    end,
  }
  dlg:label{ id = "status", text = "Status: " .. statusText }
  dlg:label{ text = "Token from: aseprite-mcp-unified token" }
  dlg:label{ text = "Keep this window open while connected." }
  dlg:separator{ text = "Settings" }
  dlg:entry{
    id = "token", label = "Token", text = prefs.token or "",
    onchange = function() prefs.token = trim(dlg.data.token) end,
  }
  dlg:number{
    id = "port", label = "Port", text = tostring(prefs.port or DEFAULT_PORT), decimals = 0,
    onchange = function() prefs.port = math.floor(tonumber(dlg.data.port) or DEFAULT_PORT) end,
  }
  dlg:check{
    id = "allowLua", text = "Allow arbitrary Lua",
    selected = prefs.allowLua == true,
    onclick = function() prefs.allowLua = dlg.data.allowLua == true end,
  }
  dlg:label{ text = "(needed only for the run_lua tool)" }
  dlg:separator{}
  dlg:button{ text = "Connect", focus = true, onclick = connect }
  dlg:button{ text = "Disconnect", onclick = function()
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
  if #trim(prefs.token) >= 16 then connect() end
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
end

function exit(plugin)
  disconnect()
  if dlg then
    local d = dlg
    dlg = nil
    pcall(function() d:close() end)
  end
end
