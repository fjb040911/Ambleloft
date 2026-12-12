// Body ownership stays in run_items so legacy callers, UTF-16 fields and their
// cascading foreign keys all refer to the same durable record.
const user="collection='messages' AND json_extract(data,'$.role')='user' AND coalesce(json_extract(data,'$.turnKey'),'')=''";
const reasoning="collection='messages' AND coalesce(json_extract(data,'$.role'),'')='assistant' AND coalesce(json_extract(data,'$.kind'),'')='reasoning'";
const trace="collection='tools' OR ("+reasoning+")";
const message="collection='messages' AND NOT ("+reasoning+")";
const common=['task_id','collection','id','turn_id','ordinal'];
const source=['run_id','collection','item_key','turn_key','position'];
const field=path=>"json_extract(data,'$."+path+"')";
const catalog=[
  {name:'turn_records',where:user,extra:{started_at:field('timing.startedAt'),finished_at:field('timing.finishedAt'),status:field('timing.outcome'),model_ref:field('model')}},
  {name:'message_records',where:message,extra:{role:field('role'),phase:field('phase')}},
  {name:'trace_records',where:trace,extra:{kind:"coalesce("+field('kind')+","+field('type')+")",status:field('status'),event_order:field('order')}},
];
function columns(c){return [...common,...Object.keys(c.extra)].join(',');}
function projection(c){return [...source,...Object.values(c.extra)].join(',');}
function definition(c,staging){
  const extras=Object.keys(c.extra).map(key=>key+(key==='event_order'?' INTEGER':' TEXT')).join(',');
  const fk=staging?'':', FOREIGN KEY(task_id,collection,id) REFERENCES run_items(run_id,collection,item_key) ON DELETE CASCADE';
  return 'CREATE TABLE '+c.name+'(task_id TEXT NOT NULL,collection TEXT NOT NULL,id TEXT NOT NULL,turn_id TEXT,ordinal INTEGER NOT NULL,'+extras+', PRIMARY KEY(task_id,collection,id)'+fk+') WITHOUT ROWID';
}
const schema={};
for(const c of catalog)schema[c.name]=definition(c,false);
schema.turn_records_cursor='CREATE INDEX turn_records_cursor ON turn_records(task_id,ordinal,id,started_at)';
schema.trace_records_position='CREATE INDEX trace_records_position ON trace_records(task_id,collection,ordinal,turn_id)';
schema.trace_records_turn='CREATE INDEX trace_records_turn ON trace_records(task_id,turn_id,event_order,collection,ordinal,id)';
schema.message_records_turn='CREATE INDEX message_records_turn ON message_records(task_id,turn_id,ordinal,id)';
for(const op of ['INSERT','UPDATE']){
  const name='record_history_'+op.toLowerCase(),body=[];
  for(const c of catalog){
    if(op==='UPDATE')body.push('DELETE FROM '+c.name+' WHERE task_id=OLD.run_id AND collection=OLD.collection AND id=OLD.item_key');
    body.push('INSERT INTO '+c.name+' SELECT '+projection(c)+' FROM run_items WHERE rowid=NEW.rowid AND ('+c.where+')');
  }
  schema[name]='CREATE TRIGGER '+name+' AFTER '+op+' ON run_items BEGIN '+body.join('; ')+'; END';
}
const turnView='CREATE VIEW conversation_turns AS SELECT t.task_id,t.id,t.ordinal,t.turn_id AS turn_key,t.started_at,i.data FROM turn_records t JOIN run_items i ON (i.run_id,i.collection,i.item_key)=(t.task_id,t.collection,t.id)';
function bodyView(name,c){
  return 'CREATE VIEW '+name+' AS SELECT c.task_id,c.turn_id,c.collection,c.id,c.ordinal AS position,i.data FROM '+c+' c JOIN run_items i ON (i.run_id,i.collection,i.item_key)=(c.task_id,c.collection,c.id)';
}
Object.assign(schema,{
  conversation_turns:turnView,
  execution_traces:bodyView('execution_traces','trace_records'),
  conversation_messages:bodyView('conversation_messages','message_records'),
});
module.exports={catalog,columns,projection,definition,schema};
