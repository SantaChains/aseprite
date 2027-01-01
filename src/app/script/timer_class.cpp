// Aseprite
// Copyright (C) 2022-2023  Igara Studio S.A.
//
// This program is distributed under the terms of
// the End-User License Agreement for Aseprite.

#ifdef HAVE_CONFIG_H
  #include "config.h"
#endif

#include "app/app.h"
#include "app/script/engine.h"
#include "app/script/luacpp.h"
#include "ui/timer.h"

#include <algorithm>
#include <cmath>

namespace app { namespace script {

namespace {

class Timer : public ui::Timer {
public:
  Timer() : ui::Timer(100) {}

  int runningRef() const { return m_runningRef; }

  void refTimer(lua_State* L)
  {
    if (m_runningRef == LUA_REFNIL) {
      lua_pushvalue(L, 1);
      m_runningRef = luaL_ref(L, LUA_REGISTRYINDEX);
    }
  }

  void unrefTimer(lua_State* L)
  {
    if (m_runningRef != LUA_REFNIL) {
      luaL_unref(L, LUA_REGISTRYINDEX, m_runningRef);
      m_runningRef = LUA_REFNIL;
    }
  }

private:
  // Reference used to keep the timer alive (so it's not garbage
  // collected) when it's running.
  int m_runningRef = LUA_REFNIL;
};

int Timer_new(lua_State* L)
{
  auto timer = push_new<Timer>(L);

  if (lua_istable(L, 1)) {
    auto type = lua_getfield(L, 1, "interval");
    if (type != LUA_TNIL)
      timer->setInterval(std::max(1, int(std::lround(lua_tonumber(L, -1) * 1000.0)))); // game-fx: round, not truncate (see Frame_set_duration)
    lua_pop(L, 1);

    type = lua_getfield(L, 1, "ontick");
    if (type == LUA_TFUNCTION) {
      lua_pushvalue(L, -1);    // Copy the function in the stack
      lua_setuservalue(L, -3); // Put the function as uservalue of the timer

      timer->Tick.connect([timer, L]() {
        if (timer->runningRef() == LUA_REFNIL)
          return;

        const int stackTop = lua_gettop(L);
        // game-fx: pin the timer userdata so GC cannot collect it inside ontick
        // while we still call timer->stop() below.
        lua_rawgeti(L, LUA_REGISTRYINDEX, timer->runningRef());
        const int pinRef = luaL_ref(L, LUA_REGISTRYINDEX);

        try {
          // Get the timer, and get the function that is inside the
          // timer uservalue
          lua_rawgeti(L, LUA_REGISTRYINDEX, timer->runningRef());
          lua_getuservalue(L, -1);
          if (lua_isfunction(L, -1)) {
            lua_remove(L, -2); // remove timer, keep function on top for pcall
            if (pcallWithTraceback(L, 0, 0) != LUA_OK) {
              std::string msg = lua_isstring(L, -1) ? lua_tostring(L, -1)
                                                    : "(unknown Lua error in Timer ontick)";
              // game-fx: stop timer on uncaught error. Otherwise "Stop script"
              // or a transient failure re-fired every interval forever (and
              // re-opened permission dialogs inside nested modal loops).
              timer->stop();
              lua_settop(L, stackTop);
              luaL_unref(L, LUA_REGISTRYINDEX, pinRef);
              App::instance()->scriptEngine()->consoleError(msg.c_str());
              return;
            }
          }
          // game-fx: restore exact stack depth (old code leaked 1 timer entry
          // on the Lua stack on EVERY failed tick).
          lua_settop(L, stackTop);
          luaL_unref(L, LUA_REGISTRYINDEX, pinRef);
        }
        catch (const std::exception& ex) {
          std::string msg = ex.what();
          timer->stop();
          lua_settop(L, stackTop);
          luaL_unref(L, LUA_REGISTRYINDEX, pinRef);
          App::instance()->scriptEngine()->consoleError(msg.c_str());
        }
      });
    }
    lua_pop(L, 1);
  }
  return 1;
}

int Timer_gc(lua_State* L)
{
  auto obj = get_obj<Timer>(L, 1);
  obj->~Timer();
  return 0;
}

int Timer_start(lua_State* L)
{
  auto obj = get_obj<Timer>(L, 1);
  obj->start();
  obj->refTimer(L);
  return 0;
}

int Timer_stop(lua_State* L)
{
  auto obj = get_obj<Timer>(L, 1);
  obj->stop();
  obj->unrefTimer(L);
  return 0;
}

int Timer_get_interval(lua_State* L)
{
  const auto timer = get_obj<Timer>(L, 1);
  lua_pushnumber(L, double(timer->interval()) / 1000.0);
  return 1;
}

int Timer_set_interval(lua_State* L)
{
  const auto timer = get_obj<Timer>(L, 1);
  int interval = int(std::lround(lua_tonumber(L, 2) * 1000.0)); // game-fx: round, not truncate (see Frame_set_duration)
  timer->setInterval(std::max(1, interval));
  return 1;
}

int Timer_get_isRunning(lua_State* L)
{
  const auto timer = get_obj<Timer>(L, 1);
  lua_pushboolean(L, timer->isRunning());
  return 1;
}

const luaL_Reg Timer_methods[] = {
  { "__gc",  Timer_gc    },
  { "start", Timer_start },
  { "stop",  Timer_stop  },
  { nullptr, nullptr     }
};

const Property Timer_properties[] = {
  { "interval",  Timer_get_interval,  Timer_set_interval },
  { "isRunning", Timer_get_isRunning, nullptr            },
  { nullptr,     nullptr,             nullptr            }
};

} // anonymous namespace

DEF_MTNAME(Timer);

void register_timer_class(lua_State* L)
{
  REG_CLASS(L, Timer);
  REG_CLASS_NEW(L, Timer);
  REG_CLASS_PROPERTIES(L, Timer);
}

}} // namespace app::script
