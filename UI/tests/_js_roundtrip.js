// Round-trips a raw config through the shipped data.js + config.js in a Node `vm`, for
// test_ui_config_contract.py.
// Usage:   node _js_roundtrip.js <data.js> <config.js>  < {"raw": <config>}
// stdout:  {hydrated, obj, optional, layout, keys}. A JS exception exits non-zero on purpose.
"use strict";
const fs = require("fs");
const vm = require("vm");

const [, , dataJsPath, configJsPath] = process.argv;
if (!dataJsPath || !configJsPath) {
  process.stderr.write("usage: node _js_roundtrip.js <data.js> <config.js> < input.json\n");
  process.exit(2);
}

// The scripts only write `window.X`, so a sandbox that is its own `window` stands in.
const sandbox = {};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(dataJsPath, "utf8"), sandbox, { filename: dataJsPath });
vm.runInContext(fs.readFileSync(configJsPath, "utf8"), sandbox, { filename: configJsPath });

const { raw } = JSON.parse(fs.readFileSync(0, "utf8"));
const hydrated = sandbox.hydrateConfig(raw);
const obj = sandbox.configToObject(hydrated);
const optional = sandbox.countOptionalParams(hydrated);
const layout = sandbox.runLayout(hydrated);
const keys = sandbox.sampleKeyIssues(hydrated);
process.stdout.write(JSON.stringify({ hydrated, obj, optional, layout, keys }));
