#!/usr/bin/env node
"use strict";
var import_index = require("./index.js");
(0, import_index.main)().then((code) => {
  process.exitCode = code;
}).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
