"""/slash-rc in Hermes Agent. Nothing of slash-rc runs until a person types it.

Then this starts `slash-rc adapter hermes` (main.mjs, one folder up), hands it what was typed, and shows what it answers. If the session
is shared now, that program stays and follows it as one more client of Hermes' gateway. Hermes shows a command's answer to the person who
typed the command, and to nobody else: the model never sees it.

Hermes tells its clients what it wants a permission for, but not which call that is about, whose it is, or how it ended. It does tell its
plugins. So this keeps the latest of that in mind, and that program can ask for it.
"""
import contextvars
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

VERSION = 1  # of what this and main.mjs tell each other. When that changes, it goes up, here and in session.mjs: see there
DESCRIPTION = "Follow and steer this session from your phone"
HEARD = []  # the latest about requests for permission, in order: see hear()
# What slash-rc's program gets of Hermes' own environment, which has keys in it. By the last four it knows whether this is a workspace in the cloud and
# whether somebody is here from afar: forCompanion() in lib/local.mjs has the same list.
KEEP = ("PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "TMPDIR", "SLASH_RC_HOME", "CODESPACES", "CLAUDE_CODE_REMOTE", "GITPOD_WORKSPACE_ID", "SSH_CONNECTION", "SSH_TTY",
        "SLASH_RC_NO_OPEN", "DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_RUNTIME_DIR", "XDG_CURRENT_DESKTOP", "XDG_DATA_DIRS", "DBUS_SESSION_BUS_ADDRESS")


def program():
    """`slash-rc install hermes` makes this file a link into slash-rc's own folder, <there>/current/adapters/hermes/plugin. The command in
    there knows where Node is, and which version is the current one."""
    return Path(os.readlink(__file__)).parents[4] / "slash-rc"


def patience():
    """How many seconds Hermes waits for the answer to a question. With a request for permission it says so itself."""
    try:
        from hermes_cli.config import load_config_readonly

        settings = load_config_readonly()
        old = (settings.get("clarify") or {}).get("timeout")
        return old if old is not None else (settings.get("agent") or {}).get("clarify_timeout")
    except Exception:  # then a phone isn't told
        return None


def others(session):
    """How many others have the session open. If slash-rc isn't in Hermes' list, that is no answer: it has lost the connection."""
    try:
        names = [viewer.name for viewer in session.viewers]
    except Exception:  # Hermes loads its plugins again when one is turned on or off, and whatever it has given them before is over then
        try:
            from hermes_cli.plugin_session import session_viewers

            names = [viewer["name"] for viewer in session_viewers()]
        except Exception:  # Hermes has changed
            return None
    return len(names) - names.count("slash-rc") if "slash-rc" in names else None


def watch(session, companion):
    """Tells it who else has the session open, so that a phone learns when the terminal was closed. Hermes answers that only here."""
    before = None
    while companion.poll() is None:
        now = [others(session), patience()]
        if now != before:
            try:
                companion.stdin.write(json.dumps(now) + "\n")
                companion.stdin.flush()
            except OSError:  # it has just ended
                pass
        before = now
        time.sleep(3)


def hear(ctx, event):
    """A request for permission, and later, with a `choice`, how it ended. A subagent has a session of its own, and `helper` is true for it.
    `joins`: somebody else asks for the same just now, and Hermes shows that only once."""
    if ":local:" not in (event.session_key or "") or event.surface == "smart":
        return  # only a session of Hermes' own terminals can be shared, and "smart" is the model that can answer in a person's place
    from gateway.session_context import get_session_env

    HEARD.append({
        "id": uuid.uuid4().hex, "key": event.session_key, "text": event.command, "why": event.description, "tool": event.tool_name,
        "call": event.tool_call_id, "session": event.session_id or get_session_env("HERMES_SESSION_ID"),
        "helper": ctx.session.in_delegated_child(), "joins": bool(event.coalesced), "choice": getattr(event, "choice", None)})
    del HEARD[:-100]


def heard(ctx, params):
    """plugin.slash-rc.heard: what is about this session and its subagents. Hermes can have loaded another version of this since the session was
    shared, so it says which one it is."""
    return {"version": VERSION, "heard": [e for e in HEARD[:] if e["key"].split(":")[-1] == ctx.session_id]}


def folder(ctx, params):
    """plugin.slash-rc.folder: where a command would run now, and what `~` is there, which can be a home of Hermes' own. A `cd` lasts, and the
    clients only hear where the session began. `of`: the key of a session, or the id of a subagent. None for what is as usual, or if Hermes
    has changed."""
    cwd = home = None
    try:
        from tools.terminal_tool import get_session_cwd

        cwd = get_session_cwd(params["of"])
    except Exception:
        pass
    try:
        from hermes_constants import get_subprocess_home

        home = get_subprocess_home()
    except Exception:
        pass
    return {"cwd": cwd, "home": home}


def clients():
    """The ports of everybody whom this gateway serves right now. Hermes doesn't say which of them sent a command, but that one is in its list
    until the command is done, also after hanging up. Without that list the gateway's own sockets have to do, and somebody who hangs up at
    once is missing there. Nobody, if this isn't the gateway."""
    try:
        listed = [client.ws.client.port for client in list(sys.modules["tui_gateway.server"]._live_transports)]
        if listed:
            return listed
    except Exception:  # Hermes has changed
        pass
    try:
        import psutil  # Hermes needs it as well

        mine = psutil.Process().net_connections("tcp")
        served = {c.laddr.port for c in mine if c.status == psutil.CONN_LISTEN}
        return [c.raddr.port for c in mine if c.raddr and c.laddr.port in served]
    except Exception:
        return []


def sent():
    """Whether one of them sent the command. Only then does Hermes have somebody to ask, should a command want to know something. For one that
    came as a message, or from an automation, it has nobody. None if Hermes has changed."""
    try:
        from hermes_cli.plugin_choices import asker_bound

        return asker_bound()
    except Exception:
        return None


def slash_rc(ctx, typed):
    about = {"version": VERSION, "pid": os.getpid(), "clients": clients(), "sent": sent(), "text": typed, "sid": ctx.session_id, "home": str(ctx.services.profile_home), "platform": ctx.platform, "patience": patience()}
    try:
        companion = subprocess.Popen(
            [program(), "adapter", "hermes"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8",
            cwd="/", env={k: os.environ[k] for k in KEEP if k in os.environ}, start_new_session=True)
        companion.stdin.write(json.dumps(about) + "\n")
        companion.stdin.flush()
        said = companion.stdout.readline()
    except OSError:
        return "slash-rc isn't where it was installed any more. Install it again: https://github.com/30h3/slash-rc"
    try:
        answer = json.loads(said)
    except ValueError:  # it never got to run, and says why: there is no Node, for example
        return said.strip() or "slash-rc didn't start."
    if answer["stays"]:
        threading.Thread(target=contextvars.copy_context().run, args=(watch, ctx.session, companion), daemon=True).start()
    else:
        companion.communicate()
    return answer["say"]


try:
    from hermes_sdk import Plugin, approval
except ImportError:  # before Hermes 1.1
    def register(ctx):
        ctx.register_command("slash-rc", lambda typed: "slash-rc needs Hermes 1.1 or later. To update it: hermes update", DESCRIPTION)
else:
    plugin = Plugin()
    # "dispatch": at once, also while Hermes works. That is when somebody wants to leave the computer.
    plugin.command("slash-rc", DESCRIPTION, args_hint="[pair|status|off]", busy_policy="dispatch")(slash_rc)
    plugin.on(approval.requested)(hear)
    plugin.on(approval.resolved)(hear)
    plugin.rpc("heard")(heard)
    plugin.rpc("folder")(folder)
