"""Agent Office as its own Windows app (pywebview), like Work Desk: a window, a tray icon, and a pop-up when a robot waits on you.

  pythonw app.py          open the window
  pythonw app.py --tray   start hidden in the tray (Windows login)
Only one copy runs: a second launch just brings the first one's window up.
The page still comes from server.js on port 4777, and the server keeps running when the app quits,
because the Trading Dashboard (port 3000) embeds the same page.
Set AO_NO_TOAST=1 to print pop-ups instead of showing them (automated checks).
"""
import os, re, socket, subprocess, sys, threading, time, urllib.request

import webview

HERE = os.path.dirname(os.path.abspath(__file__))
SERVER = 'http://localhost:' + os.environ.get('AO_PORT', '4777') + '/'
ICON = os.path.join(HERE, 'office.ico')
PORT = 47614  # laptop-only "show yourself" signal between copies of the app (Work Desk uses 47613)
window = None
quitting = False
_seen, _seen_lock = set(), threading.Lock()
hide_details = False  # tray switch for screen-sharing: pop-ups then say only who waits, not the question or command


def server_up():
    try:
        with urllib.request.urlopen(SERVER, timeout=1) as r:
            return r.status == 200
    except OSError:
        return False


def ensure_server():
    """Starts server.js the same way the login shortcut does (start.vbs /silent: no window, no browser tab), then waits for it."""
    if server_up():
        return True
    subprocess.Popen(['wscript.exe', os.path.join(HERE, 'start.vbs'), '/silent'], cwd=HERE)
    for _ in range(40):
        time.sleep(0.25)
        if server_up():
            return True
    return False


def box(text):
    import ctypes  # pythonw has no console, so say it in a box
    ctypes.windll.user32.MessageBoxW(None, text, 'Agent Office', 0x10)


def already_running():
    """True if another copy owns the port (then it was told to show its window)."""
    global listener
    listener = socket.socket()
    try:
        listener.bind(('127.0.0.1', PORT))
        listener.listen()
        return False
    except OSError:
        try:
            with socket.create_connection(('127.0.0.1', PORT), timeout=5) as c:
                c.sendall(b'show')
                if c.recv(16) == b'ok':
                    return True
        except OSError:
            pass
        box(f'Agent Office could not start: another program is using port {PORT}.')
        return True


def clean(s, n):
    """The page loads scripts from a CDN, so its words are treated as untrusted: plain text, one line, capped."""
    return re.sub(r'[\x00-\x1f\x7f]+', ' ', str(s or ''))[:n].strip()


def toast(title, body):
    if os.environ.get('AO_NO_TOAST'):
        print('pop-up:', title, '|', body, flush=True)
        return
    try:
        from windows_toasts import Toast, WindowsToaster
        t = Toast([title, body])
        t.on_activated = lambda _: show()  # clicking the pop-up opens the app
        WindowsToaster('Agent Office').show_toast(t)
    except Exception as e:  # a pop-up failing must never stop the app
        print('toast failed:', e, file=sys.stderr)


class Api:
    """What the page may call (window.pywebview.api.*)."""

    def waiting(self, items, seed=False):
        """The page's open waits [{key, title, body}]. Each new key pops up once; seed (first call after a load) only records them."""
        if not isinstance(items, list):
            return
        new = []
        with _seen_lock:
            for it in items[:20]:
                if not isinstance(it, dict):
                    continue
                key = clean(it.get('key'), 60)
                if key and key not in _seen:
                    _seen.add(key)
                    if not seed:
                        new.append((clean(it.get('title'), 80), clean(it.get('body'), 160)))
        for title, body in new[:3]:  # shortcut: at most 3 pop-ups at once; the panel lists the rest
            toast(title, 'Open Agent Office to see what' if hide_details else body)


visible = True


def set_visible(v):
    """A hidden window still draws the 3D (measured: ~29% of a core), so the page pauses it while hidden."""
    global visible
    visible = v
    try:
        window.evaluate_js('window.aoHidden = false; window.aoWake && window.aoWake()' if v else 'window.aoHidden = true')
    except Exception as e:  # page not loaded yet: on_loaded sets it
        print('pause flag not set:', e, file=sys.stderr)


def show():
    window.show()
    window.restore()
    set_visible(True)


def on_closing():
    if quitting:
        return True
    window.hide()  # closing hides to the tray, so pop-ups keep coming
    # not inline: this handler runs on the window's own thread, and waiting there for the page froze the app (found 25 Nov)
    threading.Thread(target=set_visible, args=(False,), daemon=True).start()
    return False


def quit_app(icon=None, _=None):
    global quitting
    quitting = True
    if icon:
        icon.stop()
    window.destroy()  # the server stays up for the Trading Dashboard


def listen():
    while True:
        conn, _ = listener.accept()
        with conn:
            conn.settimeout(2)  # a caller that never sends must not block the next launch's "show"
            try:
                if conn.recv(16) == b'show':
                    conn.sendall(b'ok')
                    show()
            except Exception as e:  # one failed show must not end this thread, or later launches can't reach the app
                print('show request failed:', e, file=sys.stderr)


def toggle_details(icon=None, _=None):
    global hide_details
    hide_details = not hide_details


def tray():
    import pystray
    from PIL import Image
    icon = pystray.Icon('agent-office', Image.open(ICON), 'Agent Office', pystray.Menu(
        pystray.MenuItem('Show', lambda: show(), default=True),
        pystray.MenuItem('Hide details in pop-ups', toggle_details, checked=lambda _: hide_details),
        pystray.MenuItem('Quit', quit_app)))
    icon.run_detached()
    return icon


def set_icon():
    try:
        from System import Action
        from System.Drawing import Icon
        form = window.native
        form.Invoke(Action(lambda: setattr(form, 'Icon', Icon(ICON))))
    except Exception as e:  # cosmetic only
        print('window icon not set:', e, file=sys.stderr)


def window_box(want=(1440, 900), margin=24):
    """As big as wanted, but inside the screen's work area (above the taskbar), centred. Same as Work Desk."""
    import ctypes, ctypes.wintypes as w
    try:
        u = ctypes.windll.user32
        r = w.RECT(); u.SystemParametersInfoW(0x30, 0, ctypes.byref(r), 0)  # SPI_GETWORKAREA
        k = webview.screens[0].width / u.GetSystemMetrics(0)
        left, top, wa_w, wa_h = r.left * k, r.top * k, (r.right - r.left) * k, (r.bottom - r.top) * k
    except Exception:
        return want[0], want[1], None, None
    width, height = int(min(want[0], wa_w - margin * 2)), int(min(want[1], wa_h - margin * 2))
    return width, height, int(left + (wa_w - width) / 2), int(top + (wa_h - height) / 2)


def main():
    global window, visible
    if already_running():
        return
    if not ensure_server():
        box('Agent Office could not start its server (server.js on port 4777). Is Node installed?')
        return
    import ctypes
    ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID('Huzi.AgentOffice')  # its own taskbar button
    start_hidden = '--tray' in sys.argv
    width, height, x, y = window_box()
    window = webview.create_window('Agent Office', SERVER, js_api=Api(), width=width, height=height, x=x, y=y,
                                   min_size=(1100, 700), hidden=start_hidden, background_color='#000000')
    window.events.closing += on_closing
    window.events.shown += set_icon
    window.events.loaded += lambda: set_visible(visible)  # also after a reload
    visible = not start_hidden
    threading.Thread(target=listen, daemon=True).start()
    tray()
    # private mode: nothing is stored, so an updated page always loads fresh (Work Desk had to clear a stale cache)
    webview.start(icon=ICON, debug='--debug' in sys.argv, private_mode=True)


def selftest():
    """python app.py --selftest: pop-up rules (seed is silent, each wait pops once, details hide, junk is ignored)."""
    global toast, hide_details
    shown = []
    toast = lambda t, b: shown.append((t, b))
    api = Api()
    api.waiting([{'key': 'a:1', 'title': 'Kilo needs your OK', 'body': 'Run: git push'}], seed=True)
    assert shown == [], 'waits open at start do not pop up'
    api.waiting([{'key': 'a:1', 'title': 'x', 'body': 'y'}, {'key': 'b:2', 'title': 'Comet asked\nyou', 'body': 'Which photo?'}])
    assert shown == [('Comet asked you', 'Which photo?')], shown  # only the new one, on one line
    api.waiting([{'key': 'b:2', 'title': 'x', 'body': 'y'}])
    assert len(shown) == 1, 'each wait pops up once'
    hide_details = True
    api.waiting([{'key': 'c:3', 'title': 'Fizz needs your OK', 'body': 'secret command'}])
    assert shown[-1] == ('Fizz needs your OK', 'Open Agent Office to see what')
    api.waiting('junk'); api.waiting([None, 5, {'key': ''}])
    print('app.py self-check passed')


if __name__ == '__main__':
    selftest() if '--selftest' in sys.argv else main()
