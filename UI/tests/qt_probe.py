"""Drive UI/dist in Qt WebEngine against a real API, off-screen. Used by test_e2e.py; also a dev tool:

    QT_QPA_PLATFORM=offscreen python UI/tests/qt_probe.py <root> steps.json [page.html]

Each step is one of {"js": code}, {"key": Qt key name, "shift"?, "n"?}, {"shot": png path, "clip"?: [x, y, w, h]},
with an optional "after" wait in ms (default 150). Prints one JSON line per step result, and CONSOLE lines.
"""
import json
import sys
from pathlib import Path

from PyQt6.QtCore import QFile, QIODevice, QObject, QTimer, QUrl, Qt, pyqtSlot
from PyQt6.QtTest import QTest
from PyQt6.QtWebChannel import QWebChannel
from PyQt6.QtWebEngineCore import QWebEnginePage, QWebEngineScript
from PyQt6.QtWebEngineWidgets import QWebEngineView
from PyQt6.QtWidgets import QApplication

UI = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(UI))
from api import API  # noqa: E402

#----- pywebview's js_api, rebuilt on QWebChannel: window.pywebview.api.<name>(...) returns a promise -----#
SHIM = """
new QWebChannel(qt.webChannelTransport, ch => {
  const b = ch.objects.bridge;
  // 'then' stays undefined, or awaiting the api would treat it as a promise
  window.pywebview = { api: new Proxy({}, { get: (_, name) => name === 'then' ? undefined : (...args) =>
    new Promise(res => b.call(name, JSON.stringify(args), r => res(JSON.parse(r)))) }) };
  window.dispatchEvent(new Event('pywebviewready'));
});
"""


class Bridge(QObject):
    def __init__(self, api):
        super().__init__()
        self.api = api

    @pyqtSlot(str, str, result=str)
    def call(self, name, args):
        return json.dumps(getattr(self.api, name)(*json.loads(args)))


class Page(QWebEnginePage):
    def javaScriptConsoleMessage(self, level, msg, line, src):
        print(f"CONSOLE[{level.name}] line {line}: {msg}", flush=True)


def main(root, steps_path, page_path=UI / "dist" / "index.html"):
    app = QApplication(sys.argv)
    view = QWebEngineView()
    page = Page(view)
    view.setPage(page)
    view.resize(1280, 820)
    api = API(Path(root))
    channel = QWebChannel(page)
    bridge = Bridge(api)
    channel.registerObject("bridge", bridge)
    page.setWebChannel(channel)
    lib = QFile(":/qtwebchannel/qwebchannel.js")
    lib.open(QIODevice.OpenModeFlag.ReadOnly)
    script = QWebEngineScript()
    script.setSourceCode(bytes(lib.readAll()).decode() + SHIM)
    script.setInjectionPoint(QWebEngineScript.InjectionPoint.DocumentReady)
    script.setWorldId(QWebEngineScript.ScriptWorldId.MainWorld)
    page.scripts().insert(script)

    steps = json.load(open(steps_path))
    queue = list(steps)

    def next_step():
        if not queue:
            api.shutdown()
            app.quit()
            return
        step = queue.pop(0)
        wait = step.get("after", 150)
        if "js" in step:
            def done(result, step=step):
                print(json.dumps({"step": step.get("name", step["js"][:60]), "result": result}), flush=True)
                QTimer.singleShot(wait, next_step)
            page.runJavaScript(step["js"], done)
            return
        if "key" in step:
            mods = Qt.KeyboardModifier.ShiftModifier if step.get("shift") else Qt.KeyboardModifier.NoModifier
            target = view.focusProxy() or view
            for _ in range(step.get("n", 1)):
                QTest.keyClick(target, getattr(Qt.Key, "Key_" + step["key"]), mods)
        if "shot" in step:
            image = view.grab()
            if "clip" in step:
                image = image.copy(*step["clip"])
            image.save(step["shot"])
            print(json.dumps({"step": "shot", "result": step["shot"]}), flush=True)
        QTimer.singleShot(wait, next_step)

    view.loadFinished.connect(lambda ok: QTimer.singleShot(1500, next_step))
    view.load(QUrl.fromLocalFile(str(Path(page_path).resolve())))
    view.show()
    QTimer.singleShot(120_000, app.quit)   # never hang a test run
    app.exec()


if __name__ == "__main__":
    main(*sys.argv[1:4])
