-- Export the live Aseprite Lua runtime surface (globals, enum values, class metatables
-- via debug.getregistry(), __getters/__setters, and app.* sub-objects) to JSON.
--
-- Run headless with an isolated profile (never touch your GUI profile):
--   ASEPRITE_USER_FOLDER=/tmp/ase-api-profile \
--   aseprite -b --script-param out=/abs/path/api-runtime.json --script dump_runtime_api.lua
-- Windows (cmd/PowerShell): set ASEPRITE_USER_FOLDER=<dir> before running aseprite.exe.

local function dumpTable(t)
  local fields = {}
  for k, v in pairs(t) do
    local entry = { type = type(v) }
    if type(v) == "number" or type(v) == "string" or type(v) == "boolean" then
      entry.value = v
    end
    fields[tostring(k)] = entry
  end
  return fields
end

local out = { globals = dumpTable(_G), metatables = {}, appSub = {}, globalTypes = {} }
for name in pairs(_G) do
  local v = rawget(_G, name)
  local entry = out.globals[name]
  if entry and type(v) == "table" then
    entry.keys = dumpTable(v)
  end
  out.globalTypes[name] = type(v)
end

for regKey, v in pairs(debug.getregistry()) do
  if type(v) == "table" and (rawget(v, "__getters") or rawget(v, "__index") or rawget(v, "__len") or rawget(v, "__call")) then
    local methods, metamethods = {}, {}
    for k, val in pairs(v) do
      if type(val) == "function" then
        local ks = tostring(k)
        if ks:sub(1, 2) ~= "__" then
          methods[k] = true
        else
          metamethods[k] = "function"
        end
      elseif tostring(k):sub(1, 2) == "__" and k ~= "__getters" and k ~= "__setters" then
        metamethods[k] = type(val)
      end
    end
    local getters, setters = {}, {}
    for k in pairs(rawget(v, "__getters") or {}) do getters[k] = true end
    for k in pairs(rawget(v, "__setters") or {}) do setters[k] = true end
    out.metatables[tostring(regKey)] = { methods = methods, getters = getters, setters = setters, metamethods = metamethods }
  end
end

for _, sub in ipairs({ "fs", "os", "pixelColor", "command", "preferences", "clipboard", "theme", "site", "window", "events", "editor", "range" }) do
  local ok, val = pcall(function() return app[sub] end)
  if ok and val ~= nil then
    local info = { luaType = type(val) }
    local mt = getmetatable(val)
    if type(mt) == "table" then
      info.methods, info.getters, info.setters = {}, {}, {}
      for k, f in pairs(mt) do
        if type(f) == "function" and tostring(k):sub(1, 2) ~= "__" then info.methods[k] = true end
      end
      for k in pairs(rawget(mt, "__getters") or {}) do info.getters[k] = true end
      for k in pairs(rawget(mt, "__setters") or {}) do info.setters[k] = true end
    end
    if type(val) == "table" then
      info.ownKeys = {}
      for k, f in pairs(val) do info.ownKeys[k] = type(f) end
    end
    out.appSub[sub] = info
  end
end

local outPath = (app.params and app.params.out) or "api-runtime.json"
local f = assert(io.open(outPath, "w"))
f:write(json.encode(out))
f:close()
print("API_DUMP_DONE:" .. outPath)
