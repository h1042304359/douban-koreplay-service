// Netlify Function wrapper — reuses the Vercel handler in ../../api/subject.js
// via the shared adapter in ../shared/adapter.js. No logic duplicated here.
'use strict';
const { wrapVercelHandler } = require('../shared/adapter');
const handler = require('../../api/subject.js');
exports.handler = wrapVercelHandler(handler);
