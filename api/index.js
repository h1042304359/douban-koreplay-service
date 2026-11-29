// GET / — reference-format service info JSON (douban-review).
// Koreplay's connection test reads the root address, so this must be
// JSON with ok:true — NOT an HTML page (an HTML root is what made the
// test report "连接失败" while /hot itself worked).
'use strict';
const { sendJson, serviceInfo } = require('./_lib');
module.exports = (req, res) => {
  sendJson(res, serviceInfo());
};
