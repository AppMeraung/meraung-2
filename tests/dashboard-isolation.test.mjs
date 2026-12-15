import {test} from "node:test";
import {strict as assert} from "node:assert";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

test("A second owner never sees the previous owner after a dashboard failure or late response",async()=>{
 const nodes=new Map();
 const get=key=>{
   if(!nodes.has(key))nodes.set(key,{
     classList:{remove(){},add(){},toggle(){}},rows:[],hidden:false,
     addEventListener(name,fn){this[name]=fn},querySelector:get,
     replaceChildren(...children){this.rows=children},append(){},removeAttribute(){}
   });
   return nodes.get(key);
 };
 const values=[get("#net-revenue")];
 const document={querySelector:get,querySelectorAll:selector=>selector.includes("strong")?values:[],createElement:get};
 const {promise,resolve}=Promise.withResolvers();
 const sample={mode:"sample",aggregate:{coverage:{total:1,connected:1},
 subscriptions:{coverage:{available:1},netReceiptsMinor:8100},customerPayments:{coverage:{available:0}}},
 projects:[{name:"Sample",links:[],metrics:{status:"sample"}}],generatedAt:new Date().toISOString()};
 let owner="A",loads=0;
 const context={document,URLSearchParams,location:{search:""},AbortController,FormData:class{*[Symbol.iterator](){}},
 fetch:async url=>{
   if(url.startsWith("/api/auth/"))return Response.json({authenticated:true,user:{email:"owner-"+owner}});
   if(owner!=="A")return Response.json({},{status:503});
   return loads++===0?Response.json(sample):promise;
 }};
 runInNewContext(readFileSync(new URL("../command-center/app.js",import.meta.url),"utf8"),context);
 await new Promise(finish=>setImmediate(finish));
 assert.match(get("#net-revenue").textContent,/81/);
 assert.equal(get("#project-rows").rows.length,1);
 const stale=context.loadDashboard();
 await get("#logout").click();
 owner="B";
 await get("#login-form").submit({preventDefault(){},currentTarget:{querySelector:get,reset(){}}});
 resolve(Response.json(sample));
 await stale;
 assert.equal(get("#owner-email").textContent,"owner-B");
 assert.doesNotMatch(get("#net-revenue").textContent,/81/);
 assert.equal(get("#project-rows").rows.length,0);
 assert.match(get("#data-banner").textContent,/could not be loaded/);
});
