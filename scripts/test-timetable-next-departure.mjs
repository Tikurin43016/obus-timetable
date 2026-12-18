#!/usr/bin/env node
// Regression test for PR #21 discussion_r4956594111.
//
// The is-next highlight on the timetable pages (obus_2026_kosen_s2k.html /
// obus_2026_kosen_k2s.html) must skip trips whose service calendar does not
// run on the current JST date: weekday list, excluded month-days, and public
// holidays, same as departure.js and watch.js. Example from the review:
// at 06:00 on Saturday 2026-12-19 the S2K page must mark the daily 06:20
// instead of the weekday-only 06:15桑東部絹 service; on weekdays it is 06:15.
// Sunday 2026-12-20 12:00 JST guards the weekday mapping itself: getUTCDay()
// returns 0 for Sunday while the JSON calendars list 7, so runsOnDate must
// map 0 to 7. If that mapping breaks, no calendar matches on Sundays and no
// trip receives is-next, yet every weekday/Saturday scenario still passes.
//
// This script runs the real assets/js/timetable.js in a node:vm context with
// a minimal DOM stub, a fetch stub serving the real obus_2026_kosen.json, and
// a fixed "now" per scenario, then inspects which .trip element received
// is-next. It also checks that both generated HTML pages carry a data-calendar
// attribute matching the JSON on every static .trip, that both pages
// reference the same timetable.js / timetable.css cache versions, and that
// neither page has reverted to the stale pre-fix cache version 20261217-1.
//
// Usage: node scripts/test-timetable-next-departure.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root=join(dirname(fileURLToPath(import.meta.url)),"..");
const data=JSON.parse(readFileSync(join(root,"obus_2026_kosen.json"),"utf8"));
const source=readFileSync(join(root,"assets/js/timetable.js"),"utf8");

class ClassList{
  constructor(){ this.tokens=new Set(); }
  add(...names){ for(const name of names) this.tokens.add(name); }
  toggle(name,force){
    const want=force===undefined?!this.tokens.has(name):Boolean(force);
    if(want) this.tokens.add(name); else this.tokens.delete(name);
    return want;
  }
  contains(name){ return this.tokens.has(name); }
}

class El{
  constructor(tag){
    this.tagName=tag;
    this.children=[];
    this.dataset={};
    this.attributes={};
    this.textContent="";
    this.classList=new ClassList();
    this.parentNode=null;
  }
  set className(value){ this.classList.tokens=new Set(String(value).split(/\s+/).filter(Boolean)); }
  get className(){ return [...this.classList.tokens].join(" "); }
  append(...nodes){
    for(const node of nodes){
      if(node===null||node===undefined) continue;
      if(typeof node==="string"){ this.children.push({nodeType:3,textContent:node}); continue; }
      node.parentNode=this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes){ this.children=[]; this.append(...nodes); }
  setAttribute(name,value){ this.attributes[name]=String(value); }
  collect(out){
    for(const child of this.children){
      if(child instanceof El){ out.push(child); child.collect(out); }
    }
    return out;
  }
  querySelectorAll(selector){ return this.collect([]).filter(el=>matches(el,selector)); }
  querySelector(selector){ return this.querySelectorAll(selector)[0]??null; }
}

function matches(el,selector){
  if(selector===".hour-row") return el.classList.contains("hour-row");
  if(selector===".hour") return el.classList.contains("hour");
  if(selector===".trip[data-time]") return el.classList.contains("trip")&&el.dataset.time!==undefined;
  throw new Error("Unsupported selector in DOM stub: "+selector);
}

function makeDocument(direction){
  const timetableRoot=new El("div");
  const legendRoot=new El("section");
  const statusRoot=new El("p");
  const bySelector={
    "#timetable":timetableRoot,
    "#legend":legendRoot,
    "#timetable-status":statusRoot
  };
  return {
    body:{dataset:{direction}},
    hidden:false,
    querySelector:selector=>bySelector[selector]??null,
    createElement:tag=>new El(tag),
    createDocumentFragment:()=>new El("#fragment"),
    addEventListener:()=>{},
    roots:{timetableRoot,legendRoot,statusRoot}
  };
}

function fakeDateClass(nowIso){
  const fixedMs=new Date(nowIso).getTime();
  return class FakeDate extends Date{
    constructor(...args){ super(...(args.length===0?[fixedMs]:args)); }
  };
}

async function runPage(direction,nowIso){
  const errors=[];
  const document=makeDocument(direction);
  const windowStub={
    setTimeout:()=>0,
    clearTimeout:()=>{},
    setInterval:()=>0,
    clearInterval:()=>{},
    addEventListener:()=>{}
  };
  const fetchStub=async()=>({ok:true,status:200,json:async()=>data});
  const context=vm.createContext({
    document,
    window:windowStub,
    fetch:fetchStub,
    AbortController,
    setTimeout,
    clearTimeout,
    Intl,
    Date:fakeDateClass(nowIso),
    console:{
      error:(...args)=>errors.push(args.map(String).join(" ")),
      log:()=>{},
      warn:()=>{}
    }
  });
  vm.runInContext(source,context,{filename:"assets/js/timetable.js"});
  for(let i=0;i<10;i++) await new Promise(resolve=>setImmediate(resolve));
  const trips=document.roots.timetableRoot.querySelectorAll(".trip[data-time]").map(el=>({
    time:el.dataset.time,
    route:el.dataset.route,
    calendar:el.dataset.calendar,
    isNext:el.classList.contains("is-next"),
    isPast:el.classList.contains("is-past")
  }));
  return {trips,errors,statusText:document.roots.statusRoot.textContent};
}

let failures=0;
function check(label,condition,detail){
  if(condition){
    console.log("PASS",label);
  }else{
    failures++;
    console.log("FAIL",label,detail===undefined?"":detail);
  }
}

async function expectNext(label,direction,nowIso,expected,options={}){
  const {trips,errors,statusText}=await runPage(direction,nowIso);
  check(label+": no console errors",errors.length===0,errors.join(" | "));
  check(label+": highlight ran (status text set)",statusText!=="",JSON.stringify(statusText));
  const next=trips.filter(trip=>trip.isNext);
  check(label+": exactly one is-next",next.length===1,"got "+next.length+": "+JSON.stringify(next));
  if(next.length===1){
    const actual=next[0];
    check(
      label+": is-next is "+expected.time+" "+expected.route+" ("+expected.calendar+")",
      actual.time===expected.time&&actual.route===expected.route&&actual.calendar===expected.calendar,
      "got "+JSON.stringify(actual)
    );
  }
  if(options.pastTime){
    const past=trips.find(trip=>trip.time===options.pastTime);
    check(
      label+": "+options.pastTime+" is is-past and not is-next",
      Boolean(past&&past.isPast&&!past.isNext),
      JSON.stringify(past)
    );
  }
}

function checkStaticHtml(){
  const toMin=value=>{
    const [hour,minute]=String(value).split(":").map(Number);
    return hour*60+minute;
  };
  const pages=[
    ["S2K","obus_2026_kosen_s2k.html"],
    ["K2S","obus_2026_kosen_k2s.html"]
  ];
  const htmlByFile={};
  for(const [direction,file] of pages){
    const html=readFileSync(join(root,file),"utf8");
    htmlByFile[file]=html;
    const block=html.split("<!-- STATIC_TIMETABLE_START -->")[1]?.split("<!-- STATIC_TIMETABLE_END -->")[0]??"";
    const found=[...block.matchAll(/<div class="trip(?: has-stop)?" data-route="([^"]+)" data-time="([^"]+)" data-calendar="([^"]+)"/g)]
      .map(match=>({route:match[1],time:match[2],calendar:match[3]}));
    const expected=[...data[direction]]
      .sort((a,b)=>toMin(a.display_time)-toMin(b.display_time))
      .map(trip=>({route:trip.route_id,time:trip.display_time,calendar:trip.calendar_id}));
    check(file+": static .trip count matches JSON ("+expected.length+")",found.length===expected.length,"got "+found.length);
    const mismatches=[];
    for(let i=0;i<Math.max(found.length,expected.length);i++){
      const actual=found[i],want=expected[i];
      if(!actual||!want||actual.route!==want.route||actual.time!==want.time||actual.calendar!==want.calendar){
        mismatches.push({index:i,found:actual,expected:want});
      }
    }
    check(file+": every static .trip data-calendar matches the JSON",mismatches.length===0,JSON.stringify(mismatches.slice(0,3)));
  }
  const jsVersion=html=>html.match(/assets\/js\/timetable\.js\?v=([^"]+)/)?.[1];
  const cssVersion=html=>html.match(/assets\/css\/timetable\.css\?v=([^"]+)/)?.[1];
  const [s2k,k2s]=pages.map(([,file])=>htmlByFile[file]);
  check(
    "both HTMLs reference the same timetable.js cache version",
    Boolean(jsVersion(s2k))&&jsVersion(s2k)===jsVersion(k2s),
    jsVersion(s2k)+" vs "+jsVersion(k2s)
  );
  check(
    "both HTMLs reference the same timetable.css cache version",
    Boolean(cssVersion(s2k))&&cssVersion(s2k)===cssVersion(k2s),
    cssVersion(s2k)+" vs "+cssVersion(k2s)
  );
  // Commit 3e8d424 shipped ?v=20261217-1 before the calendar-aware is-next
  // fix. The equality checks above cannot see both pages reverting to that
  // stale version together, so reject exactly this version on either page;
  // any future version bump keeps passing.
  const STALE_CACHE_VERSION="20261217-1";
  check(
    "neither HTML references the stale timetable.js cache version "+STALE_CACHE_VERSION,
    jsVersion(s2k)!==STALE_CACHE_VERSION&&jsVersion(k2s)!==STALE_CACHE_VERSION,
    jsVersion(s2k)+" vs "+jsVersion(k2s)
  );
  check(
    "neither HTML references the stale timetable.css cache version "+STALE_CACHE_VERSION,
    cssVersion(s2k)!==STALE_CACHE_VERSION&&cssVersion(k2s)!==STALE_CACHE_VERSION,
    cssVersion(s2k)+" vs "+cssVersion(k2s)
  );
}

const scenarios=[
  ["S2K Sat 2026-12-19 06:00 JST (review finding: weekday-only 06:15 must be skipped)","S2K","2026-12-19T06:00:00+09:00",{time:"06:20",route:"joto",calendar:"daily"}],
  ["S2K Fri 2026-12-18 06:00 JST (weekday control: 06:15 runs)","S2K","2026-12-18T06:00:00+09:00",{time:"06:15",route:"kuwa",calendar:"kuwa_mon_fri"}],
  ["S2K Tue 2026-12-29 06:00 JST (kuwa excluded_month_days 12-29)","S2K","2026-12-29T06:00:00+09:00",{time:"06:20",route:"joto",calendar:"daily"}],
  ["S2K Tue 2026-12-22 06:00 JST (normal Tuesday control)","S2K","2026-12-22T06:00:00+09:00",{time:"06:15",route:"kuwa",calendar:"kuwa_mon_fri"}],
  ["S2K Mon 2027-01-11 06:00 JST (public holiday; kuwa_mon_fri runs on holidays)","S2K","2027-01-11T06:00:00+09:00",{time:"06:15",route:"kuwa",calendar:"kuwa_mon_fri"}],
  ["S2K Mon 2027-01-11 20:50 JST (public holiday; joto_weekday 21:00 skipped)","S2K","2027-01-11T20:50:00+09:00",{time:"21:00",route:"taka",calendar:"daily"}],
  ["S2K Fri 2026-12-18 20:50 JST (weekday control; joto_weekday 21:00 runs)","S2K","2026-12-18T20:50:00+09:00",{time:"21:00",route:"joto",calendar:"joto_weekday"}],
  ["K2S Sat 2026-12-19 05:53 JST (joto_weekday 05:55 skipped on Saturday)","K2S","2026-12-19T05:53:00+09:00",{time:"06:27",route:"taka",calendar:"daily"},{pastTime:"05:52"}],
  ["K2S Fri 2026-12-18 05:53 JST (weekday control: 05:55 runs)","K2S","2026-12-18T05:53:00+09:00",{time:"05:55",route:"joto",calendar:"joto_weekday"},{pastTime:"05:52"}],
  ["K2S Mon 2027-01-11 05:53 JST (public holiday; joto_weekday 05:55 skipped)","K2S","2027-01-11T05:53:00+09:00",{time:"06:27",route:"taka",calendar:"daily"},{pastTime:"05:52"}],
  ["K2S Tue 2026-12-29 07:00 JST (kuwa excluded_month_days 12-29)","K2S","2026-12-29T07:00:00+09:00",{time:"07:27",route:"taka",calendar:"daily"}],
  ["K2S Tue 2026-12-22 07:00 JST (normal Tuesday control: 07:14 runs)","K2S","2026-12-22T07:00:00+09:00",{time:"07:14",route:"kuwa",calendar:"kuwa_mon_fri"}],
  ["S2K Sun 2026-12-20 12:00 JST (Sunday: 0->7 weekday mapping, daily 12:05 is next)","S2K","2026-12-20T12:00:00+09:00",{time:"12:05",route:"taka",calendar:"daily"}],
  ["K2S Sun 2026-12-20 12:00 JST (Sunday: 0->7 weekday mapping, daily 12:07 is next)","K2S","2026-12-20T12:00:00+09:00",{time:"12:07",route:"taka",calendar:"daily"}]
];

for(const [label,direction,nowIso,expected,options] of scenarios){
  await expectNext(label,direction,nowIso,expected,options);
}
checkStaticHtml();

if(failures>0){
  console.error("\n"+failures+" check(s) failed");
  process.exit(1);
}
console.log("\nAll checks passed");
