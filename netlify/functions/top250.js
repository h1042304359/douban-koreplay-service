// Netlify Function wrapper — reuses the Vercel handler in ../../api/top250.js
// via the shared adapter in ../shared/adapter.js. No logic duplicated here.
'use strict';
const { wrapVercelHandler } = require('../shared/adapter');
const handler = require('../../api/top250.js');
exports.handler = wrapVercelHandler(handler);
