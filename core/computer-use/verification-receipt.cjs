'use strict';
const {randomUUID}=require('node:crypto');

// Call only from host observation and dispatch boundaries. Keep content out of audit records.
function receipt(method,targetRef,stage,checkId) {
  return {id:randomUUID(),observedAt:new Date().toISOString(),method,targetRef,
    environment:process.platform+'-'+process.arch,stage,...(checkId?{checkId}:{})};
}
module.exports={receipt};
