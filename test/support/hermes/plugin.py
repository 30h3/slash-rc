"""As much of Hermes as slash-rc's plugin needs, for the test of what that notes when somebody types the command. Its argument is the
plugin's file. It prints one line of JSON for each case: what the plugin said, and what it had handed to slash-rc by then."""
import collections
import importlib.util
import json
import subprocess
import sys
import types
from pathlib import Path

HANDED = Path(sys.argv[1]).parent / "handed"


def module(name, **has):
    """Hermes has a module of that name, with this in it. Without anything in it, it has none."""
    sys.modules.pop(name, None)
    if has:
        sys.modules[name] = types.ModuleType(name)
        sys.modules[name].__dict__.update(has)


class Plugin:
    """Hermes' own takes note of what a plugin has. This only keeps the command."""

    def command(self, name, *_, **__):
        return lambda f: self.__dict__.update({name: f})

    def on(self, *_):
        return lambda f: f

    rpc = on


Address, Socket = collections.namedtuple("Address", "host port"), collections.namedtuple("Socket", "laddr raddr status")
Client, WebSocket = collections.namedtuple("Client", "ws"), collections.namedtuple("WebSocket", "client")
here = Address("127.0.0.1", 4711)
sockets = [
    Socket(here, (), "LISTEN"), Socket(here, Address("127.0.0.1", 5003), "ESTABLISHED"),
    Socket(Address("127.0.0.1", 6001), Address("192.0.2.7", 443), "ESTABLISHED"),  # to a model
]

module("hermes_sdk", Plugin=Plugin, approval=types.SimpleNamespace(requested="", resolved=""))
spec = importlib.util.spec_from_file_location("slash_rc", sys.argv[1])
plugin = importlib.util.module_from_spec(spec)
spec.loader.exec_module(plugin)
command = getattr(plugin.plugin, "slash-rc")
ctx = types.SimpleNamespace(session_id="local-1", platform="local", services=types.SimpleNamespace(profile_home=Path("/home/ada/.hermes")), session=None)
connected = set()
start = subprocess.Popen


def later(*args, **more):
    """By the time that slash-rc is started, whoever sent it can be gone."""
    connected.clear()
    return start(*args, **more)


subprocess.Popen = later


def case(listed=None, open_sockets=(), asker=None):
    connected.update(Client(WebSocket(Address("127.0.0.1", port))) for port in listed or ())
    module("tui_gateway.server", **({} if listed is None else {"_live_transports": connected}))
    module("psutil", CONN_LISTEN="LISTEN", Process=lambda: types.SimpleNamespace(net_connections=lambda kind: list(open_sockets)))
    module("hermes_cli.plugin_choices", **({} if asker is None else {"asker_bound": lambda: asker}))
    said = command(ctx, "pair")
    print(json.dumps([said, json.loads(HANDED.read_text())]))


case(listed=[5001, 5002], open_sockets=sockets, asker=True)
case(listed=[5001], asker=False)  # it came as a message
case(open_sockets=sockets)  # a later Hermes, which has neither
case(listed=[], open_sockets=sockets[2:])  # not in the gateway

print(json.dumps(plugin.heard(ctx, {})))


class Over:
    """A session, after Hermes has loaded its plugins again."""

    @property
    def viewers(self):
        raise RuntimeError


# Who else has it open: as documented, then after that, and then in a Hermes that has changed.
names = ["hermes-cli", None, "slash-rc"]
module("hermes_cli.plugin_session", session_viewers=lambda: [{"name": n} for n in names])
now = types.SimpleNamespace(viewers=[types.SimpleNamespace(name=n) for n in names])
both = [plugin.others(now), plugin.others(Over()), plugin.others(types.SimpleNamespace(viewers=now.viewers[:2]))]
module("hermes_cli.plugin_session")
print(json.dumps([*both, plugin.others(Over())]))

# Where commands run now, and their home. Then a Hermes that has changed.
module("tools.terminal_tool", get_session_cwd=lambda of: f"/work/{of}")
module("hermes_constants", get_subprocess_home=lambda: "/home/ada/.hermes/home")
print(json.dumps(plugin.folder(ctx, {"of": "atlas"})))
module("tools.terminal_tool")
module("hermes_constants")
print(json.dumps(plugin.folder(ctx, {"of": "atlas"})))
