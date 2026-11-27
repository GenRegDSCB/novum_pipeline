// Drives the shipped UI/src/*.jsx under Node, transpiled by the vendored Babel, for
// test_ui_config_contract.py. No DOM: components are called and their trees walked, and App
// runs on a minimal hooks runtime against a mocked bridge.
//
// Usage:   node _jsx_harness.js <path/to/UI>  < input.json
// stdin:   {"scenario": "field", "section": <window name>, "raw": <config>, "field": <name>,
//           "typed": [[<"a"|"b"|"value">, <string>], ...]}
//          `field` names a NullableField, or a NumberSubcard by its label.
//       |  {"scenario": "app", "loads": [<load_config result>, ...], "actions": [<name>, ...],
//           "bridge": "late"?, "run": <run_pipeline result>?}
//          A result is returned as-is, except {"__throw__": msg} (rejects) and
//          {"__pending__": true} (never settles). Actions: "save", "run", "reload".
//          "late" mounts App on an empty `api: {}`, then fills it and fires pywebviewready.
//       |  {"scenario": "highlight", "text": <YAML text>}
// stdout:  the scenario's JSON result. A JS exception exits non-zero on purpose.
"use strict";
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");

const [, , uiDir] = process.argv;
if (!uiDir) {
  process.stderr.write("usage: node _jsx_harness.js <UI dir> < input.json\n");
  process.exit(2);
}
const input = JSON.parse(fs.readFileSync(0, "utf8"));

// The options @babel/standalone gives a <script type="text/babel"> that names none of its own.
const PAGE_BABEL_OPTIONS = {
  presets: ["react", "env"],
  plugins: ["transform-class-properties", "transform-object-rest-spread",
            "transform-flow-strip-types"],
};

//----- Babel's output for one .jsx, cached by a hash of path, Babel, options and source (the
//      big files take ~0.8 s each). A miss loads Babel and replaces that file's old entry -----//
const CACHE_DIR = path.join(os.tmpdir(), "novum-ui-jsx-cache");
function transpile(file, loadBabel) {
  const source = fs.readFileSync(file, "utf8");
  const { size, mtimeMs } = fs.statSync(path.join(uiDir, "vendor/babel.min.js"));
  const key = crypto.createHash("sha1")
    .update(JSON.stringify([file, size, mtimeMs, PAGE_BABEL_OPTIONS])).update(source).digest("hex");
  const base = `${path.basename(file)}-`;
  const hit = path.join(CACHE_DIR, `${base}${key}.js`);
  if (fs.existsSync(hit)) return fs.readFileSync(hit, "utf8");
  const { code } = loadBabel().transform(source, { ...PAGE_BABEL_OPTIONS, filename: file });
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.readdirSync(CACHE_DIR).filter((f) => f.startsWith(base))
    .forEach((f) => fs.rmSync(path.join(CACHE_DIR, f), { force: true }));
  fs.writeFileSync(`${hit}.${process.pid}`, code);
  fs.renameSync(`${hit}.${process.pid}`, hit);
  return code;
}

//----- One page's globals: the vendored libraries, then the scripts in page order, each .jsx
//      in its own function scope as in the page -----//
function loadPage({ withApp, prepare }) {
  const sandbox = { console, setImmediate };
  sandbox.window = sandbox.self = sandbox;
  vm.createContext(sandbox);
  const run = (rel) => {
    const file = path.join(uiDir, rel);
    vm.runInContext(fs.readFileSync(file, "utf8"), sandbox, { filename: file });
  };
  const loadBabel = () => sandbox.Babel || (run("vendor/babel.min.js"), sandbox.Babel);
  const runJsx = (rel) => {
    const file = path.join(uiDir, rel);
    vm.runInContext(`(function () {\n${transpile(file, loadBabel)}\n})();`, sandbox, { filename: file });
  };
  run("vendor/react.production.min.js");
  if (prepare) prepare(sandbox);
  ["src/data.js", "src/yaml.js", "src/config.js"].forEach(run);
  ["src/components.jsx", "src/sections.jsx"].concat(withApp ? ["src/app.jsx"] : []).forEach(runJsx);
  return sandbox;
}

//----- Every element in a tree, depth first, through any element-valued prop; never calls a
//      component -----//
function elements(node, out = []) {
  if (Array.isArray(node)) { node.forEach((n) => elements(n, out)); return out; }
  if (!node || typeof node !== "object" || !node.props) return out;
  out.push(node);
  Object.values(node.props).forEach((v) => elements(v, out));
  return out;
}

//----- The visible strings of a tree: string/number children only, never attribute values -----//
function text(node) {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object" || !node.props) return "";
  return Object.entries(node.props)
    .filter(([k, v]) => k === "children" || (v && typeof v === "object"))
    .map(([, v]) => text(v)).join("");
}

//----- "field": type into one field of a section, re-rendering between keystrokes, and report
//      what it rendered and what Save writes -----//
function runField(sandbox) {
  let cfg = sandbox.hydrateConfig(input.raw);
  const render = () => sandbox[input.section]({ cfg, setCfg: (next) => { cfg = next; } });
  const field = () => {
    const el = elements(render()).find((e) =>
      (e.type === sandbox.NullableField && e.props.name === input.field)
      || (e.type === sandbox.NumberSubcard && e.props.label === input.field));
    if (!el) throw new Error(`no NullableField or NumberSubcard named ${input.field} in ${input.section}`);
    return el;
  };
  const inputs = () => elements(field().type(field().props)).filter((e) => e.type === "input");

  for (const [side, typed] of input.typed || []) {
    const box = inputs()[side === "b" ? 1 : 0];
    box.props.onChange({ target: { value: typed } });
  }
  const { name, doc, kind, pairLabels, forcedNull } = field().props;
  return {
    props: { name, doc, kind, pairLabels: pairLabels || null, forcedNull: !!forcedNull },
    inputs: inputs().map((e) => ({ step: e.props.step, inputMode: e.props.inputMode })),
    sectionText: text(render()),
    hasSelect: elements(render()).some((e) => e.type === sandbox.SelectSubcard),
    obj: sandbox.configToObject(cfg),
  };
}

//----- Just enough of React's hooks for App; effects run after each explicit render -----//
function hooksRuntime(sandbox) {
  const slots = [];
  let cursor = 0;
  let effects = [];
  const changed = (prev, deps) => !prev || !deps || deps.some((d, i) => !Object.is(d, prev[i]));
  sandbox.React = Object.assign({}, sandbox.React, {
    useState(init) {
      const s = slots[cursor] || (slots[cursor] = { v: typeof init === "function" ? init() : init });
      cursor += 1;
      return [s.v, (next) => { s.v = typeof next === "function" ? next(s.v) : next; }];
    },
    useRef(init) {
      const s = slots[cursor] || (slots[cursor] = { current: init });
      cursor += 1;
      return s;
    },
    useMemo(fn, deps) {
      const s = slots[cursor] || (slots[cursor] = {});
      cursor += 1;
      if (changed(s.deps, deps)) { s.deps = deps; s.v = fn(); }
      return s.v;
    },
    useEffect(fn, deps) {
      const s = slots[cursor] || (slots[cursor] = {});
      cursor += 1;
      if (s.ran && !changed(s.deps, deps)) return;
      effects.push(() => {
        if (typeof s.cleanup === "function") s.cleanup();
        Object.assign(s, { ran: true, deps, cleanup: fn() });
      });
    },
  });
  return (Component) => {
    cursor = 0;
    effects = [];
    const tree = Component({});
    effects.forEach((e) => e());
    return tree;
  };
}

//----- "app": mount App over a mocked bridge, play the actions, report writes and screen -----//
async function runApp() {
  const calls = { load: 0, save: [], run: [] };
  const loads = (input.loads || []).slice();
  const answer = (next) => {
    if (next && next.__pending__) return new Promise(() => {});
    if (next && next.__throw__) return Promise.reject(new Error(next.__throw__));
    return Promise.resolve(JSON.parse(JSON.stringify(next)));
  };
  const api = {
    load_config: () => {
      calls.load += 1;
      return answer(loads.length ? loads.shift() : {});
    },
    save_config: (obj) => { calls.save.push(obj); return Promise.resolve({ ok: true, path: "Config/config.yaml" }); },
    run_pipeline: (obj) => { calls.run.push(obj); return answer(input.run || { ok: true, pid: 1 }); },
  };

  let mounted = null;
  let render = null;
  const late = input.bridge === "late";
  const bridge = { api: late ? {} : api };
  const listeners = [];
  const sandbox = loadPage({
    withApp: true,
    prepare: (sb) => {
      render = hooksRuntime(sb);
      const noop = () => {};
      Object.assign(sb, {
        pywebview: bridge,
        localStorage: { getItem: () => null, setItem: noop },
        document: { documentElement: { setAttribute: noop }, getElementById: () => ({}) },
        ReactDOM: { createRoot: () => ({ render: (el) => { mounted = el; } }) },
        addEventListener: (type, fn) => { if (type === "pywebviewready") listeners.push(fn); },
        removeEventListener: (type, fn) => {
          const i = listeners.indexOf(fn);
          if (i >= 0) listeners.splice(i, 1);
        },
        setTimeout: () => 0, clearTimeout: noop, setInterval: () => 0, clearInterval: noop,
      });
    },
  });
  const App = mounted.type;
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const step = async () => { render(App); await settle(); return render(App); };

  let tree = await step();
  if (late) {
    Object.assign(bridge.api, api);
    listeners.splice(0).forEach((fn) => fn());
    tree = await step();
  }
  for (const action of input.actions || []) {
    const bar = elements(tree).find((e) => e.type === sandbox.ActionsBar);
    if (action === "save") await bar.props.onSave();
    else if (action === "run") await bar.props.onRun();
    else if (action === "reload") {
      const button = elements(tree).find((e) => e.type === "button" && /Reload/.test(text(e)));
      if (!button) throw new Error("no Reload button on screen");
      await button.props.onClick();
    } else throw new Error(`unknown action ${action}`);
    tree = await step();
  }
  // ActionsBar holds no hooks, so it can be rendered on its own to read its status line.
  const bar = elements(tree).find((e) => e.type === sandbox.ActionsBar);
  const barTree = bar.type(bar.props);
  const runButton = elements(barTree).find((e) => e.type === "button" && e.props.className === "btn primary");
  const overlay = elements(tree).find((e) => e.type === sandbox.RunOverlay);
  return { loadCalls: calls.load, saveCalls: calls.save, runCalls: calls.run, text: text(tree),
           barText: text(barTree), runDisabled: !!runButton.props.disabled,
           runStatus: overlay ? overlay.props.status : null };
}

(async () => {
  let result;
  if (input.scenario === "field") result = runField(loadPage({ withApp: false }));
  else if (input.scenario === "app") result = await runApp();
  else if (input.scenario === "highlight") {
    result = { html: loadPage({ withApp: false }).highlightYAML(input.text) };
  }
  else throw new Error(`unknown scenario ${input.scenario}`);
  process.stdout.write(JSON.stringify(result));
})().catch((err) => {
  process.stderr.write(`${err && err.stack || err}\n`);
  process.exit(1);
});
