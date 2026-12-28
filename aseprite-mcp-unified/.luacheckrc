-- Luacheck config for Aseprite Lua code in aseprite-mcp-unified.
-- Validates against the real Aseprite host globals/fields exported by
-- ../aseprite-docs/lua-api/luacheck-globals.lua (generated from runtime metatables).
-- Run via `npm run check:lua` (injects ASEPRITE_LUA_API_DIR and ensures luacheck.exe).

std = "lua54"
max_line_length = false
unused_secondaries = false

local function load_api_globals()
  local candidates = {}
  local env = os.getenv("ASEPRITE_LUA_API_DIR")
  if env and env ~= "" then
    candidates[#candidates + 1] = (env:gsub("\\", "/")) .. "/luacheck-globals.lua"
  end
  candidates[#candidates + 1] = "../aseprite-docs/lua-api/luacheck-globals.lua"
  candidates[#candidates + 1] = "aseprite-docs/lua-api/luacheck-globals.lua"
  for _, p in ipairs(candidates) do
    local ok, tbl = pcall(dofile, p)
    if ok and type(tbl) == "table" then return tbl end
  end
  error("Cannot load luacheck-globals.lua; set ASEPRITE_LUA_API_DIR")
end

read_globals = load_api_globals()
read_globals.SAVE_FILE = { type = "boolean" }

files["extension/main.lua"] = {
  -- init/exit are the Aseprite extension entry globals; SAVE_FILE is written for _eval chunks.
  globals = { "init", "exit", "SAVE_FILE" },
  -- Bridge intentionally rebinds print around _eval to capture script output and restores it.
  ignore = { "121/print", "112/print" },
}

files[".cache/lua-lint/*.lua"] = {
  -- Generated bodies share PRELUDE/luaOpen prefixes and omit optional branches as `if nil then ... end`.
  -- Global/field checks (1xx), redefined locals (4xx) and syntax errors stay fully enabled.
  ignore = { "211", "212", "213", "511", "611" },
}
