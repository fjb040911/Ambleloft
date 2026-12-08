'use strict';
// Literal, read-only operations approved for verified terminal input.
const allowedDiagnostics=Object.freeze(['uname -s','uname -m','uptime','df -h','systemctl -t service --state=running --no-pager','systemctl list-units --type=service --state=running --no-pager','ps -A -o pid,comm']);
module.exports={allowedDiagnostics};
