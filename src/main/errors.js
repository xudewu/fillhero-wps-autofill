'use strict';

class WpsError extends Error {
  constructor(message, { kind = 'api', code = null, httpStatus = null, detail = '' } = {}) {
    super(message);
    this.name = 'WpsError';
    this.kind = kind;
    this.code = code;
    this.httpStatus = httpStatus;
    this.detail = detail;
  }
}

function makeError(kind, message, extra = {}) {
  return new WpsError(message, { kind, ...extra });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = { WpsError, makeError, sleep };
