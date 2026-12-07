'use strict';
const http=require('node:http');
const net=require('node:net');
const {randomBytes}=require('node:crypto');

// Chrome's proxy also covers redirect hops and the first request of a new tab.
// HTTPS stays encrypted from the browser to the authorized server.
async function originProxy(target){
  const username='session',password=randomBytes(32).toString('hex');
  const expected='Basic '+Buffer.from(username+':'+password).toString('base64');
  const sockets=new Set();
  function track(socket){sockets.add(socket);socket.once('close',()=>sockets.delete(socket));return socket;}
  const server=http.createServer((request,response)=>{
    if(request.headers['proxy-authorization']!==expected){
      response.writeHead(407,{'Proxy-Authenticate':'Basic realm="session"'}).end();return;
    }
    let url;
    try{url=new URL(request.url);}catch{}
    if(target.protocol!=='http:'||url?.origin!==target.origin||url.username||url.password){
      response.writeHead(403).end();return;
    }
    const headers={...request.headers,host:target.host};
    delete headers['proxy-authorization'];delete headers['proxy-connection'];
    const upstream=http.request(url,{method:request.method,headers,agent:false},incoming=>{
      response.writeHead(incoming.statusCode,incoming.headers);incoming.pipe(response);
      incoming.on('error',()=>response.destroy());
    });
    upstream.on('socket',track);upstream.on('error',()=>response.destroy());
    response.once('close',()=>upstream.destroy());request.pipe(upstream);
  });
  server.on('connection',track);
  server.on('connect',(req,client,head)=>{
    if(req.headers['proxy-authorization']!==expected){
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="session"\r\nConnection: close\r\n\r\n');return;
    }
    if(target.protocol!=='https:'||req.url!==target.hostname+':'+(target.port||'443')){
      client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;
    }
    const upstream=track(net.connect(Number(target.port)||443,target.hostname.replace(/^\[|\]$/g,'')));
    client.once('close',()=>upstream.destroy());upstream.on('error',()=>client.destroy());client.on('error',()=>upstream.destroy());
    upstream.once('connect',()=>{
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if(head.length)upstream.write(head);client.pipe(upstream).pipe(client);
    });
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  return {config:{server:'http://127.0.0.1:'+server.address().port,username,password},close(){server.close();for(const socket of sockets)socket.destroy();}};
}
module.exports={originProxy};
