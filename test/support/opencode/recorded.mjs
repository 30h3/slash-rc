// What OpenCode 2.6.7 said, recorded from its server and shortened by hand.

export const SESSION = {"id":"ses_atlas","outcome":"succeeded","time":{"created":1798279199939,"updated":1798279207791,"busy":1798279207791,"idle":1798279208075},"title":"Notes","location":{"directory":"/work/atlas"}};

// A conversation as GET /api/session/:id/message gives it: a bit of everything.
export const MESSAGES = [
  {"id":"msg_1","time":{"created":1798279200000},"text":"Is there a notes.txt?","type":"user"},
  {"id":"msg_2","time":{"created":1798279200004,"completed":1798279200258},"type":"assistant","content":[{"type":"tool","id":"call_1","name":"shell","state":{"status":"completed","input":{"command":"ls notes.txt"},"content":[{"type":"text","text":"notes.txt\n"}],"metadata":{"status":"completed","exit":0}},"time":{"created":1798279200007,"completed":1798279200257}}],"finish":"tool-calls"},
  {"id":"msg_3","time":{"created":1798279200263,"completed":1798279200330},"type":"assistant","content":[{"type":"text","text":"Yes, there is a notes.txt."}],"finish":"stop"},
  {"id":"msg_4","time":{"created":1798279200334},"type":"idle","outcome":"succeeded"},
  {"id":"msg_5","time":{"created":1798279200662},"text":"What comes first in /usr/share?","type":"user"},
  {"id":"msg_6","time":{"created":1798279200665,"completed":1798279201374},"type":"assistant","content":[{"type":"tool","id":"call_2","name":"shell","state":{"status":"error","input":{"command":"cd /usr/share && ls | head -1"},"error":{"type":"permission.rejected","message":"The user denied this."}},"time":{"created":1798279200667,"completed":1798279201373}}],"finish":"tool-calls"},
  {"id":"msg_7","time":{"created":1798279201379,"completed":1798279201481},"type":"assistant","content":[{"type":"text","text":"I may not look there."}],"finish":"stop"},
  {"id":"msg_8","time":{"created":1798279201482},"type":"idle","outcome":"succeeded"},
  {"id":"msg_9","time":{"created":1798279203484},"text":"I'd like a pizza.","type":"user"},
  {"id":"msg_10","time":{"created":1798279203487,"completed":1798279203736},"type":"assistant","content":[{"type":"tool","id":"call_3","name":"question","state":{"status":"error","input":{"questions":[{"question":"Which toppings?","header":"Toppings","multiple":true,"options":[{"label":"Olives","description":""},{"label":"Basil","description":""},{"label":"Capers","description":""}]}]},"error":{"type":"aborted","message":"The user dismissed this question"}},"time":{"created":1798279203493,"completed":1798279203736}}],"finish":"error","error":{"type":"aborted","message":"Step interrupted"}},
  {"id":"msg_11","time":{"created":1798279203740},"type":"idle","outcome":"interrupted"},
  {"id":"msg_12","metadata":{"slash-rc":{"msg":"abcdefgh12345678"}},"time":{"created":1798279203796},"text":"Also the linter","type":"user"},
  {"id":"msg_13","time":{"created":1798279203799,"completed":1798279203878},"type":"assistant","content":[{"type":"text","text":"The linter has nothing to say."}],"finish":"stop"},
  {"id":"msg_14","time":{"created":1798279203879},"type":"idle","outcome":"succeeded"},
  {"id":"msg_15","metadata":{"background":true},"time":{"created":1798279203901,"completed":1798279203904},"type":"shell","shellID":"sh_1","command":"echo mine","status":"exited","exit":0,"output":{"output":"mine\n","size":5}},
  {"id":"msg_16","metadata":{"source":"shell","shellID":"sh_1","state":"completed","exit":0},"time":{"created":1798279203908},"text":"The following shell command was executed by the user:\n<background-result kind=\"shell\" id=\"sh_1\" state=\"completed\" command=\"echo mine\">\nmine\n\n</background-result>","type":"synthetic"},
  {"id":"msg_17","time":{"created":1798279203908},"text":"Have somebody look into it.","type":"user"},
  {"id":"msg_18","time":{"created":1798279203910,"completed":1798279203918},"type":"assistant","content":[{"type":"tool","id":"call_4","name":"subagent","state":{"status":"completed","input":{"agent":"general","description":"Look into it","prompt":"Look into it."},"content":[{"type":"text","text":"The subagent is working in the background (sessionID: ses_helper)."}],"metadata":{"sessionID":"ses_helper","status":"running"}},"time":{"created":1798279203913,"completed":1798279203918}}],"finish":"tool-calls"},
  {"id":"msg_19","time":{"created":1798279203922,"completed":1798279204262},"type":"assistant","content":[{"type":"text","text":"Somebody is on it."}],"finish":"stop"},
  {"id":"msg_20","metadata":{"source":"subagent","childID":"ses_helper","agent":"General","state":"completed"},"time":{"created":1798279204265},"text":"<background-result kind=\"subagent\" sessionID=\"ses_helper\" state=\"completed\" description=\"Look into it\">\nSeen.\n</background-result>","description":"Look into it","type":"synthetic"},
  {"id":"msg_21","time":{"created":1798279204268,"completed":1798279204401},"type":"assistant","content":[{"type":"text","text":"They have seen it."}],"finish":"stop"},
  {"id":"msg_22","time":{"created":1798279204403},"type":"idle","outcome":"succeeded"},
  {"id":"msg_23","time":{"created":1798279206942},"text":"Count to fifty.","type":"user"},
  {"id":"msg_24","time":{"created":1798279206949,"completed":1798279207687},"type":"assistant","content":[{"type":"text","text":"One, two"}],"finish":"error","error":{"type":"aborted","message":"Step interrupted"}},
  {"id":"msg_25","time":{"created":1798279207688},"type":"idle","outcome":"interrupted"},
  {"id":"msg_26","time":{"created":1798279207742},"text":"Go on.","type":"user"},
  {"id":"msg_27","time":{"created":1798279207745,"completed":1798279207752},"type":"assistant","content":[],"finish":"error","error":{"type":"provider.auth","message":"No such key","status":401}},
  {"id":"msg_28","time":{"created":1798279207753},"type":"idle","outcome":"failed","error":{"type":"provider.auth","message":"No such key","status":401}},
  {"type":"compaction","id":"msg_29","metadata":{},"time":{"created":1798279207792},"status":"completed","summary":"## Objective\n- Notes"},
  {"id":"msg_30","time":{"created":1798279208075},"type":"idle","outcome":"succeeded"},
];

// One turn, as GET /api/event told it, and with each event the message it is about, as it was right then.
export const TURN = [
  {"type":"session.execution.started","created":1798279199997,"data":{"sessionID":"ses_atlas"}},
  {"type":"session.inbox.delivered","created":1798279200000,"data":{"sessionID":"ses_atlas","inboxID":"msg_1"},"message":{"id":"msg_1","time":{"created":1798279200000},"text":"Is there a notes.txt?","type":"user"}},
  {"type":"session.tool.called","created":1798279200007,"data":{"sessionID":"ses_atlas","assistantMessageID":"msg_2","id":"call_1","input":{"command":"ls notes.txt"}},"message":{"id":"msg_2","time":{"created":1798279200004},"type":"assistant","content":[{"type":"tool","id":"call_1","name":"shell","state":{"status":"running","input":{"command":"ls notes.txt"},"metadata":{}},"time":{"created":1798279200007}}]}},
  {"type":"permission.asked","created":1798279200009,"data":{"id":"per_1","sessionID":"ses_atlas","action":"shell","resources":["ls notes.txt"],"source":{"type":"tool","messageID":"msg_2","id":"call_1"}}},
  {"type":"session.usage.updated","created":1798279200058,"data":{"sessionID":"ses_atlas"}},
  {"type":"session.renamed","created":1798279200058,"data":{"sessionID":"ses_atlas","title":"Looking for notes"}},
  {"type":"permission.replied","created":1798279200249,"data":{"sessionID":"ses_atlas","requestID":"per_1","reply":"once"}},
  {"type":"session.tool.progress","created":1798279200254,"data":{"sessionID":"ses_atlas","assistantMessageID":"msg_2","id":"call_1","metadata":{"shellID":"sh_2"}},"message":{"id":"msg_2","time":{"created":1798279200004},"type":"assistant","content":[{"type":"tool","id":"call_1","name":"shell","state":{"status":"running","input":{"command":"ls notes.txt"},"metadata":{"shellID":"sh_2"}},"time":{"created":1798279200007}}]}},
  {"type":"shell.exited","created":1798279200257,"data":{"id":"sh_2","exit":0,"status":"exited"}},
  {"type":"session.tool.success","created":1798279200257,"data":{"sessionID":"ses_atlas","assistantMessageID":"msg_2","id":"call_1","content":[{"type":"text","text":"notes.txt\n"}],"metadata":{"status":"completed","exit":0}},"message":{"id":"msg_2","time":{"created":1798279200004,"completed":1798279200258},"type":"assistant","content":[{"type":"tool","id":"call_1","name":"shell","state":{"status":"completed","input":{"command":"ls notes.txt"},"content":[{"type":"text","text":"notes.txt\n"}],"metadata":{"status":"completed","exit":0}},"time":{"created":1798279200007,"completed":1798279200257}}],"finish":"tool-calls"}},
  {"type":"session.step.ended","created":1798279200258,"data":{"sessionID":"ses_atlas","assistantMessageID":"msg_2","finish":"tool-calls"},"message":{"id":"msg_2","time":{"created":1798279200004,"completed":1798279200258},"type":"assistant","content":[{"type":"tool","id":"call_1","name":"shell","state":{"status":"completed","input":{"command":"ls notes.txt"},"content":[{"type":"text","text":"notes.txt\n"}],"metadata":{"status":"completed","exit":0}},"time":{"created":1798279200007,"completed":1798279200257}}],"finish":"tool-calls"}},
  {"type":"session.text.delta","created":1798279200266,"data":{"sessionID":"ses_atlas","assistantMessageID":"msg_3","ordinal":0,"delta":"Yes, "},"message":{"id":"msg_3","time":{"created":1798279200263},"type":"assistant","content":[{"type":"text","text":"Yes, "}]}},
  {"type":"session.text.delta","created":1798279200329,"data":{"sessionID":"ses_atlas","assistantMessageID":"msg_3","ordinal":0,"delta":"there is a notes.txt."},"message":{"id":"msg_3","time":{"created":1798279200263,"completed":1798279200330},"type":"assistant","content":[{"type":"text","text":"Yes, there is a notes.txt."}],"finish":"stop"}},
  {"type":"session.text.ended","created":1798279200329,"data":{"sessionID":"ses_atlas","assistantMessageID":"msg_3","ordinal":0,"text":"Yes, there is a notes.txt."},"message":{"id":"msg_3","time":{"created":1798279200263,"completed":1798279200330},"type":"assistant","content":[{"type":"text","text":"Yes, there is a notes.txt."}],"finish":"stop"}},
  {"type":"session.step.ended","created":1798279200330,"data":{"sessionID":"ses_atlas","assistantMessageID":"msg_3","finish":"stop"},"message":{"id":"msg_3","time":{"created":1798279200263,"completed":1798279200330},"type":"assistant","content":[{"type":"text","text":"Yes, there is a notes.txt."}],"finish":"stop"}},
  {"type":"session.execution.succeeded","created":1798279200334,"data":{"sessionID":"ses_atlas"}},
];

// Requests for permission, and the messages with the calls they are for.
export const REQUESTS = {
  command: {"id":"per_1","sessionID":"ses_atlas","action":"shell","resources":["ls notes.txt"],"source":{"type":"tool","messageID":"msg_2","id":"call_1"}},
  folder: {"id":"per_2","sessionID":"ses_atlas","action":"external_directory","resources":["/usr/share/*"],"source":{"type":"tool","messageID":"msg_6","id":"call_2"}},
  parts: {"id":"per_3","sessionID":"ses_atlas","action":"shell","resources":["ls","head -1"],"source":{"type":"tool","messageID":"msg_6","id":"call_2"}},
  partsOf: {"id":"msg_6","time":{"created":1798279200665},"type":"assistant","content":[{"type":"tool","id":"call_2","name":"shell","state":{"status":"running","input":{"command":"cd /usr/share && ls | head -1"},"metadata":{}},"time":{"created":1798279200667}}]},
  file: {"id":"per_4","sessionID":"ses_atlas","action":"edit","resources":["new.txt"],"metadata":{"files":[{"file":"new.txt","patch":"Index: new.txt\n===================================================================\n--- new.txt\n+++ new.txt\n@@ -0,0 +1,2 @@\n+one\n+two\n","status":"added","additions":2,"deletions":0}]},"source":{"type":"tool","messageID":"msg_31","id":"call_5"}},
  fileOf: {"id":"msg_31","time":{"created":1798279201534},"type":"assistant","content":[{"type":"tool","id":"call_5","name":"write","state":{"status":"running","input":{"path":"new.txt","content":"one\ntwo\n"},"metadata":{}},"time":{"created":1798279201536}}]},
  over: {"id":"per_7","sessionID":"ses_atlas","action":"edit","resources":["config.yml"],"metadata":{"files":[{"file":"config.yml","patch":"Index: config.yml\n===================================================================\n--- config.yml\n+++ config.yml\n@@ -1,3 +1,1 @@\n-retries: 3\n--- a comment\n-timeout: 10\n+retries: 6\n","status":"modified","additions":1,"deletions":3}]},"source":{"type":"tool","messageID":"msg_36","id":"call_10"}},
  overOf: {"id":"msg_36","time":{"created":1798279203000},"type":"assistant","content":[{"type":"tool","id":"call_10","name":"write","state":{"status":"running","input":{"path":"config.yml","content":"retries: 6\n"},"metadata":{}},"time":{"created":1798279203002}}]},
  program: {"id":"per_5","sessionID":"ses_atlas","action":"external_directory","resources":["/work/*"],"source":{"type":"tool","messageID":"msg_32","id":"call_6"}},
  programOf: {"id":"msg_32","time":{"created":1798279201894},"type":"assistant","content":[{"type":"tool","id":"call_6","name":"execute","state":{"status":"running","input":{"code":"return await tools.shell({ command: \"cd /work && ls | head -1\" })"},"metadata":{"toolCalls":[{"tool":"shell","status":"running","input":{"command":"cd /work && ls | head -1"}}]}},"time":{"created":1798279201896}}]},
  server: {"id":"per_6","sessionID":"ses_atlas","action":"my_notes_search","resources":["*"],"save":["*"],"metadata":{"input":{"query":"pizza","limit":3}},"source":{"type":"tool","messageID":"msg_35","id":"call_9"}},
  serverOf: {"id":"msg_35","time":{"created":1798279202010},"type":"assistant","content":[{"type":"tool","id":"call_9","name":"execute","state":{"status":"running","input":{"code":"return await tools.my_notes.search({ query: \"pizza\", limit: 3 })"},"metadata":{"toolCalls":[{"tool":"my_notes.search","status":"running","input":{"query":"pizza","limit":3}}]}},"time":{"created":1798279202012}}]},
};

// Questions are forms.
export const FORMS = {
  one: {"id":"frm_1","sessionID":"ses_atlas","title":"Questions","metadata":{"kind":"question","tool":{"messageID":"msg_33","id":"call_7"}},"fields":[{"key":"q0","title":"Color","description":"Which color do you want?","type":"string","options":[{"value":"Red","label":"Red","description":"Warm"},{"value":"Blue","label":"Blue","description":"Cool"}],"custom":true}]},
  two: {"id":"frm_2","sessionID":"ses_atlas","title":"Questions","metadata":{"kind":"question","tool":{"messageID":"msg_34","id":"call_8"}},"fields":[{"key":"q0","title":"Color","description":"Which color do you want?","type":"string","options":[{"value":"Red","label":"Red","description":"Warm"},{"value":"Blue","label":"Blue","description":"Cool"}],"custom":true},{"key":"q1","title":"Size","description":"Which size?","type":"string","options":[{"value":"Small","label":"Small","description":"Fits a pocket"},{"value":"Large","label":"Large","description":"Doesn't"}],"custom":true}]},
  many: {"id":"frm_3","sessionID":"ses_atlas","title":"Questions","metadata":{"kind":"question","tool":{"messageID":"msg_10","id":"call_3"}},"fields":[{"key":"q0","title":"Toppings","description":"Which toppings?","type":"multiselect","options":[{"value":"Olives","label":"Olives","description":""},{"value":"Basil","label":"Basil","description":""},{"value":"Capers","label":"Capers","description":""}],"custom":true}]},
  // What an MCP server asks. OpenCode can't say for which session.
  server: {"id":"frm_4","sessionID":"global","title":"my notes is requesting input","metadata":{"kind":"mcp-elicitation","server":"my notes","message":"We would like to know you."},"fields":[{"key":"name","title":"Name","description":"What is your name?","required":true,"type":"string"},{"key":"color","title":"Color","type":"string","options":[{"value":"red","label":"red"},{"value":"blue","label":"blue"}],"custom":false},{"key":"age","title":"Age","required":true,"type":"integer"},{"key":"sure","title":"Sure?","type":"boolean"}]},
};
