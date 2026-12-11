'use strict';

// Resolve once per chat task. A failed observation or uncertain click must
// never switch implementations under a live window grant.
function desktopBackend({platform,arch,env={}}=process){
  if(platform!=='win32'||arch!=='x64')return 'native';
  const choice=env.AMBLELOFT_WINDOWS_DRIVER;
  if(choice==='uia')return 'uia';
  if(choice==='windows-mcp'||choice==='windows-mcp-experimental')return 'windows-mcp';
  if(choice)return 'unavailable';
  return env.AMBLELOFT_WINDOWS_MCP_PYTHON?'windows-mcp':'uia';
}
module.exports={desktopBackend};
