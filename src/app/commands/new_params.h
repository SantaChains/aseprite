// Aseprite
// Copyright (C) 2019-2024  Igara Studio S.A.
//
// This program is distributed under the terms of
// the End-User License Agreement for Aseprite.

#ifndef APP_COMMANDS_NEW_PARAMS_H
#define APP_COMMANDS_NEW_PARAMS_H

#include "app/commands/command.h"
#include "app/commands/params.h"
#include "app/context.h"

#include <algorithm>
#include <functional>
#include <map>
#include <string>
#include <utility>
#include <vector>

#ifdef ENABLE_SCRIPTING
extern "C" struct lua_State;
#endif

namespace app {

class ParamBase {
public:
  virtual ~ParamBase() {}
  virtual void resetValue() = 0;
  virtual void fromString(const std::string& value) = 0;
  // game-fx (2027-01-01): canonical value serialization. toString() is the
  // config/ini string form (fromString(toString()) round-trips the value);
  // toLuaLiteral() is the Lua literal used by macro recording /
  // app.command.XXX{ key = <literal> }.
  virtual std::string toString() const = 0;
  virtual std::string toLuaLiteral() const = 0;
  virtual bool isSet() const = 0;
  // game-fx (2027-01-01): true for scalar params (bool/int/double) that are
  // worth extracting into a macro's parameter table.
  virtual bool isScalarValue() const { return false; }
#ifdef ENABLE_SCRIPTING
  virtual void fromLua(lua_State* L, int index) = 0;
#endif
};

class NewParams {
public:
  void addParam(const char* id, ParamBase* param) { m_params[id] = param; }

  void resetValues()
  {
    for (auto& pair : m_params)
      pair.second->resetValue();
  }

  ParamBase* getParam(const std::string& id)
  {
    auto it = m_params.find(id);
    if (it != m_params.end())
      return it->second;
    else
      return nullptr;
  }

  template<typename Fn>
  void forEachParam(Fn fn) const
  {
    // Aliases share one ParamBase; report each underlying param once (under
    // the first id in map order).
    std::vector<const ParamBase*> seen;
    for (const auto& pair : m_params) {
      if (std::find(seen.begin(), seen.end(), pair.second) != seen.end())
        continue;
      seen.push_back(pair.second);
      fn(pair.first, *pair.second);
    }
  }

private:
  std::map<std::string, ParamBase*> m_params;
};

template<typename T>
class Param : public ParamBase {
public:
  Param(NewParams* params, const T& defaultValue, const char* id)
    : m_defaultValue(defaultValue)
    , m_value(defaultValue)
  {
    if (id)
      params->addParam(id, this);
  }

  Param(NewParams* params, const T& defaultValue, const std::initializer_list<const char*> ids)
    : Param(params, defaultValue, nullptr)
  {
    for (const auto& id : ids)
      params->addParam(id, this);
  }

  bool isSet() const override { return m_isSet; }

  void resetValue() override
  {
    m_value = m_defaultValue;
    m_isSet = false;
  }

  void fromString(const std::string& value) override;
  // Defined as explicit specializations in new_params.cpp (and next to
  // fromString for the few command-local param enums).
  std::string toString() const override;
  std::string toLuaLiteral() const override;
  // game-fx (2027-01-01): false by default; specialized inline below for
  // bool/int/double (macro parameterization markers).
  bool isScalarValue() const override { return false; }
#ifdef ENABLE_SCRIPTING
  void fromLua(lua_State* L, int index) override;
#endif

  const T& operator()() const { return m_value; }

  T& operator()(const T& value)
  {
    m_value = value;
    m_isSet = true;
    return m_value;
  }

private:
  void setValue(const T& value) { operator()(value); }

  T m_defaultValue;
  T m_value;
  bool m_isSet = false;
};

// game-fx (2027-01-01): scalar markers for macro parameterization.
template<>
inline bool Param<bool>::isScalarValue() const
{
  return true;
}
template<>
inline bool Param<int>::isScalarValue() const
{
  return true;
}
template<>
inline bool Param<double>::isScalarValue() const
{
  return true;
}

// game-fx (2027-01-01): one serialized param entry (macro parameterization
// needs id/literal pairs, not just the joined body string).
struct SerializedParamLua {
  std::string id;
  std::string luaLiteral;
  bool scalar = false;
};

class CommandWithNewParamsBase : public Command {
public:
  template<typename... Args>
  CommandWithNewParamsBase(Args&&... args) : Command(std::forward<Args>(args)...)
  {
  }

#ifdef ENABLE_SCRIPTING
  void loadParamsFromLuaTable(lua_State* L, int index);
#endif
  // game-fx (2027-01-01): serialize the params that are currently set into a
  // Lua table body: `key = <literal>, ...`. Used by macro recording and
  // param introspection (fxd.macro / fxd.commandParams).
  std::string serializeParamsLua(bool* anySet = nullptr) const;
  // Structured form of the same data (id / literal / scalar flag), in
  // serialization order. Macro parameterization consumes this.
  std::vector<SerializedParamLua> serializedParamsList(bool* anySet = nullptr) const;
  bool anyParamSet() const;
  bool hasParamId(const std::string& id) const
  {
    bool found = false;
    forEachParam([&](const std::string& pid, const ParamBase&) {
      if (pid == id)
        found = true;
    });
    return found;
  }
  // True when the last loadParams() came from Lua/explicit params rather than
  // from a bare menu/shortcut invocation (macro recorder heuristic for
  // "interactive dialog step").
  bool lastLoadWasProgrammatic() const { return m_lastLoadProgrammatic; }

protected:
  void onLoadParams(const Params& params) override;

  virtual void onResetValues() = 0;
  virtual ParamBase* onGetParam(const std::string& k) = 0;
  virtual void forEachParam(
    const std::function<void(const std::string&, const ParamBase&)>& fn) const = 0;

private:
  bool m_lastLoadProgrammatic = false;
#ifdef ENABLE_SCRIPTING
  bool m_skipLoadParams = false;
#endif
};

template<typename T>
class CommandWithNewParams : public CommandWithNewParamsBase {
public:
  template<typename... Args>
  CommandWithNewParams(Args&&... args) : CommandWithNewParamsBase(std::forward<Args>(args)...)
  {
  }

  T& params() { return m_params; }
  const T& params() const { return m_params; }

protected:
  void onResetValues() override { m_params.resetValues(); }

  ParamBase* onGetParam(const std::string& k) override { return m_params.getParam(k); }

  void forEachParam(
    const std::function<void(const std::string&, const ParamBase&)>& fn) const override
  {
    m_params.forEachParam(fn);
  }

private:
  T m_params;
};

// Common logic to know if we should add a file to recent files. We
// offer two params: "ui" and "recent", if "recent" is specified, we
// do what it says. In other case "ui" is like the default value of
// "recent", i.e. if there is ui=true, we add to recent, if there is
// ui=false, we don't add it.
template<typename T>
inline bool should_add_file_to_recents(const Context* ctx, const T& params)
{
  ASSERT(ctx);
  return (ctx->isUIAvailable() &&
          ((params.recent.isSet() && params.recent()) || (!params.recent.isSet() && params.ui())));
}

} // namespace app

#endif
