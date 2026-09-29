#!/usr/bin/env bash
#
# Bring up a virtual display before handing over to the app, but only when one
# was asked for.
#
# The backfill runs headless and must pay nothing for a feature it does not
# use: no Xvfb, no VNC, no window manager. Setting RESEARCH_DISPLAY is the
# single switch that turns the watchable desktop on.
set -euo pipefail

if [ -n "${RESEARCH_DISPLAY:-}" ]; then
  DISPLAY_NUM="${RESEARCH_DISPLAY#:}"
  echo "[desktop] starting Xvfb on ${RESEARCH_DISPLAY}"

  # 1280x800 matches the viewport the agent uses, so what a watcher sees is
  # what is captured as evidence rather than a differently-sized rendering.
  #
  # `-nolisten tcp` refuses X connections over the network, which is the whole
  # of the security benefit here. Do NOT also pass `-nolisten unix`: that
  # disables the Unix socket, which is the ONLY transport Chrome and x11vnc
  # have left once TCP is off, so the display comes up and nothing can attach
  # to it.
  # Clear the previous run's socket and lock before starting.
  #
  # A restarting container keeps its filesystem, so /tmp/.X11-unix/X99 and
  # /tmp/.X99-lock survive from the last run. Xvfb then refuses to start
  # ("Server is already active for display 99") while the stale socket makes an
  # existence check PASS — so the script concludes the display is up, and
  # openbox, x11vnc and every headed Chrome afterwards fail with "Failed to
  # open the display". Seen on a container that restarted for an unrelated
  # reason; it would hit the backfill the same way.
  rm -f "/tmp/.X11-unix/X${DISPLAY_NUM}" "/tmp/.X${DISPLAY_NUM}-lock"

  Xvfb "${RESEARCH_DISPLAY}" -screen 0 1280x800x24 -nolisten tcp >/tmp/xvfb.log 2>&1 &
  XVFB_PID=$!

  # The socket alone is not proof, per the above. The process must also still
  # be alive, which is what distinguishes "started" from "left a socket behind".
  ready=0
  for _ in $(seq 1 100); do
    if [ -e "/tmp/.X11-unix/X${DISPLAY_NUM}" ] && kill -0 "$XVFB_PID" 2>/dev/null; then
      ready=1; break
    fi
    kill -0 "$XVFB_PID" 2>/dev/null || break
    sleep 0.1
  done
  if [ "$ready" != "1" ]; then
    echo "[desktop] Xvfb failed to start on ${RESEARCH_DISPLAY}:" >&2
    cat /tmp/xvfb.log >&2 || true
    exit 1
  fi

  DISPLAY="${RESEARCH_DISPLAY}" openbox &

  # x11vnc listens on loopback ONLY. The VNC protocol here carries no
  # authentication of its own; everything reaching it must come through the
  # reverse proxy, which applies the same basic auth as the rest of the site.
  # Binding 0.0.0.0 would publish an unauthenticated remote desktop of a
  # machine holding unreviewed research.
  x11vnc -display "${RESEARCH_DISPLAY}" -localhost -listen 127.0.0.1 -rfbport 5900 \
         -forever -shared -nopw -quiet -noxdamage &

  # websockify bridges the browser's WebSocket to VNC's TCP. Bound to all
  # interfaces because the proxy may be another container; the security
  # boundary is the proxy's auth, not this port.
  websockify --web=/usr/share/novnc 6080 127.0.0.1:5900 >/dev/null 2>&1 &

  echo "[desktop] noVNC on :6080 (proxy it behind auth; never expose it directly)"
fi

exec "$@"
