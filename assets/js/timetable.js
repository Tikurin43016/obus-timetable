const DATA_URL="./obus_2026_kosen.json";
const STOP_LABELS={gate:"正門",entrance:"入口",nakakuki2:"中二"};
const ROUTE_ORDER=["taka","joto","kuwa"];
const CALENDAR_MARKS={daily:"",joto_weekday:"※",kuwa_mon_fri:"◆"};
const CALENDAR_DESCRIPTIONS={
  joto_weekday:"※ 平日のみ",
  kuwa_mon_fri:"◆ 月～金運行（土・日・12/29～1/3は運休）"
};
const timetableRoot=document.querySelector("#timetable");
const legendRoot=document.querySelector("#legend");
const direction=document.body.dataset.direction;
const statusRoot=document.querySelector("#timetable-status");
let highlightTimeout=null;
let highlightInterval=null;
let highlightListenersBound=false;
let calendars=null;
let holidays=new Set();

main().catch(error=>{
  console.error(error);
  renderError("時刻表を読み込めませんでした。しばらくしてから再読み込みしてください。");
});

async function main(){
  if(direction!=="S2K"&&direction!=="K2S") throw new Error("Unknown direction");
  try{
    const data=await loadData();
    if(!Array.isArray(data.S2K)||!Array.isArray(data.K2S)) throw new Error("Invalid timetable data");
    calendars=data.calendars??null;
    holidays=new Set(data.public_holidays??[]);
    const trips=data[direction].slice().sort((a,b)=>toMin(a.display_time)-toMin(b.display_time));
    renderTimetable(data,trips);
    renderLegend(data,trips);
  }catch(error){
    console.error(error);
    renderError("時刻表を読み込めませんでした。しばらくしてから再読み込みしてください。");
  }
  startHighlightTimer();
}

async function loadData(){
  const controller=new AbortController();
  const timeout=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await fetch(DATA_URL,{cache:"no-store",signal:controller.signal});
    if(!response.ok) throw new Error(String(response.status));
    return await response.json();
  }finally{
    clearTimeout(timeout);
  }
}

function toMin(value){
  const [hour,minute]=String(value).split(":").map(Number);
  return hour*60+minute;
}

function renderTimetable(data,trips){
  const fragment=document.createDocumentFragment();
  const groups=new Map();

  for(const trip of trips){
    const hour=Number(trip.display_time.split(":")[0]);
    if(!groups.has(hour)) groups.set(hour,[]);
    groups.get(hour).push(trip);
  }

  for(const [hour,list] of groups){
    const row=document.createElement("div");
    row.className=list.some(trip=>trip.route_id==="kuwa")
      ?"hour-row has-stop-row"
      :"hour-row";

    const hourCell=document.createElement("div");
    hourCell.className="hour";
    hourCell.textContent=hour;
    hourCell.setAttribute("aria-hidden","true");

    const tripList=document.createElement("div");
    tripList.className="trips";
    tripList.setAttribute("role","list");
    tripList.setAttribute("aria-label",hour+"時台");

    for(const trip of list) tripList.append(createTrip(data,trip));
    row.append(hourCell,tripList);
    fragment.append(row);
  }

  timetableRoot.replaceChildren(fragment);
}

function nowInTokyo(){
  const parts=new Intl.DateTimeFormat("en-US",{
    timeZone:"Asia/Tokyo",
    year:"numeric",
    month:"2-digit",
    day:"2-digit",
    hour:"2-digit",
    minute:"2-digit",
    hourCycle:"h23"
  }).formatToParts(new Date());
  const year=Number(parts.find(part=>part.type==="year").value);
  const month=Number(parts.find(part=>part.type==="month").value);
  const day=Number(parts.find(part=>part.type==="day").value);
  const hour=Number(parts.find(part=>part.type==="hour").value);
  const minute=Number(parts.find(part=>part.type==="minute").value);
  const weekday=new Date(Date.UTC(year,month-1,day)).getUTCDay();
  return {year,month,day,hour,weekday,minutes:hour*60+minute};
}

function dateKey(date){
  return [
    String(date.year).padStart(4,"0"),
    String(date.month).padStart(2,"0"),
    String(date.day).padStart(2,"0")
  ].join("-");
}

// Same service-day determination as departure.js and watch.js:
// weekday list, excluded month-days, and public-holiday exclusion.
function runsOnDate(calendarId,date){
  const calendar=calendars?.[calendarId];
  if(!calendar) return false;

  const weekday=date.weekday===0?7:date.weekday;
  if(Array.isArray(calendar.weekdays)&&!calendar.weekdays.includes(weekday)) return false;

  const monthDay=String(date.month).padStart(2,"0")+"-"+String(date.day).padStart(2,"0");
  if(Array.isArray(calendar.excluded_month_days)&&calendar.excluded_month_days.includes(monthDay)) return false;

  if(calendar.public_holidays===false&&holidays.has(dateKey(date))) return false;

  return true;
}

function startHighlightTimer(){
  updateCurrentHour();
  window.clearTimeout(highlightTimeout);
  window.clearInterval(highlightInterval);

  const now=new Date();
  const delay=60000-(now.getSeconds()*1000+now.getMilliseconds())+100;
  highlightTimeout=window.setTimeout(()=>{
    updateCurrentHour();
    highlightInterval=window.setInterval(updateCurrentHour,60000);
  },delay);

  if(highlightListenersBound) return;
  highlightListenersBound=true;
  document.addEventListener("visibilitychange",()=>{
    if(!document.hidden) updateCurrentHour();
  });
  window.addEventListener("pageshow",()=>updateCurrentHour());
}

function updateCurrentHour(){
  const now=nowInTokyo();
  const {hour,minutes}=now;

  for(const row of timetableRoot.querySelectorAll(".hour-row")){
    const rowHour=Number(row.querySelector(".hour")?.textContent);
    row.classList.toggle("current-hour",rowHour===hour);
  }

  if(statusRoot) statusRoot.textContent="現在"+hour+"時台の便をハイライトしています。";

  const today={year:now.year,month:now.month,day:now.day,weekday:now.weekday};
  let nextMarked=false;
  for(const item of timetableRoot.querySelectorAll(".trip[data-time]")){
    const isPast=toMin(item.dataset.time)<minutes;
    item.classList.toggle("is-past",isPast);
    const isNext=!nextMarked&&!isPast&&runsOnDate(item.dataset.calendar,today);
    item.classList.toggle("is-next",isNext);
    if(isNext) nextMarked=true;
  }
}

function createTrip(data,trip){
  const stop=data.stops[trip.college_stop_id];
  const label=STOP_LABELS[trip.college_stop_id]??stop?.name??trip.college_stop_id;
  const [,minute]=trip.display_time.split(":");
  const mark=CALENDAR_MARKS[trip.calendar_id]??"";
  const showStop=trip.route_id==="kuwa";

  const item=document.createElement("div");
  item.className=showStop?"trip has-stop":"trip";
  item.dataset.route=trip.route_id;
  item.dataset.time=trip.display_time;
  item.dataset.calendar=trip.calendar_id;
  item.setAttribute("role","listitem");
  item.setAttribute(
    "aria-label",
    [
      trip.display_time,
      stop?.name??trip.college_stop_id,
      CALENDAR_DESCRIPTIONS[trip.calendar_id]??""
    ].filter(Boolean).join("、")
  );

  if(showStop){
    const destination=document.createElement("span");
    destination.className="trip-stop";
    destination.textContent=label;
    item.append(destination);
  }

  const time=document.createElement("span");
  time.className="trip-time";
  time.textContent=minute;

  if(mark){
    const sup=document.createElement("sup");
    sup.textContent=mark;
    time.append(sup);
  }

  item.append(time);
  return item;
}

function renderLegend(data,trips){
  const presentRoutes=new Set(trips.map(trip=>trip.route_id));
  const routeIds=ROUTE_ORDER.filter(id=>presentRoutes.has(id));
  const stopIds=[...new Set(
    trips
      .filter(trip=>trip.route_id==="kuwa")
      .map(trip=>trip.college_stop_id)
  )];

  const calendarIds=[...new Set(trips.map(trip=>trip.calendar_id))]
    .filter(id=>CALENDAR_DESCRIPTIONS[id]);

  const rows=[];

  if(routeIds.length){
    rows.push(
      legendRow(
        "路線",
        routeIds.map(id=>routeLegendItem(id,data.routes[id]?.name??id))
      )
    );
  }

  if(stopIds.length){
    rows.push(
      legendRow(
        "停留所",
        stopIds.map(id=>legendItem((STOP_LABELS[id]??id)+"＝"+(data.stops[id]?.name??id)))
      )
    );
  }

  if(direction==="K2S"){
    rows.push(
      legendRow(
        "補正時分",
        [legendItem(
          "各時刻は、のりばまでの徒歩時間として高専正門 0分、小山高専入口 6分、中久喜二丁目 9分を差し引いて表示しています。"
        )]
      )
    );
  }

  if(calendarIds.length){
    rows.push(
      legendRow(
        "運行日",
        calendarIds.map(id=>legendItem(CALENDAR_DESCRIPTIONS[id]))
      )
    );
  }

  rows.push(
    legendRow(
      "案内",
      [noticeLegendItem(data)]
    )
  );

  legendRoot.replaceChildren(...rows);
}

function legendRow(title,items){
  const row=document.createElement("div");
  row.className="legend-row";

  const heading=document.createElement("span");
  heading.className="legend-title";
  heading.textContent=title;

  const list=document.createElement("div");
  list.className="legend-items";
  list.append(...items);

  row.append(heading,list);
  return row;
}

function legendItem(text){
  const item=document.createElement("span");
  item.className="legend-item";
  item.textContent=text;
  return item;
}

function routeLegendItem(routeId,text){
  const item=legendItem(text);
  item.classList.add("route-key");
  item.dataset.route=routeId;
  return item;
}

function routeName(routeId,text){
  const span=document.createElement("span");
  span.className="route-name";
  span.dataset.route=routeId;
  span.textContent=text;
  return span;
}

function noticeLegendItem(data){
  const item=document.createElement("span");
  item.className="legend-item";
  item.append(
    routeName("taka",data.routes.taka?.name??"高岳線"),
    "は小山高専入口、",
    routeName("joto",data.routes.joto?.name??"城東中久喜線"),
    "は高専正門を発着します。",
    routeName("kuwa",data.routes.kuwa?.name??"桑東部絹路線"),
    "は各便の停留所表示をご確認ください。"
  );
  return item;
}

function renderError(message){
  // Keep the statically rendered timetable available when the JSON request fails.
  if(timetableRoot.querySelector(".hour-row")) return;
  const paragraph=document.createElement("p");
  paragraph.className="status-message error";
  paragraph.textContent=message;
  timetableRoot.replaceChildren(paragraph);
  legendRoot.replaceChildren();
}
