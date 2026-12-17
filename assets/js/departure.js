const DATA_URL=document.body.dataset.dataUrl??"../obus_2026_kosen.json";
const direction=document.body.dataset.direction==="K2S"?"K2S":"S2K";
const MAX_ROWS=5;
const SOURCE_NOTICE="出典：小山市公式時刻表（高岳線・城東中久喜線・桑東部絹路線）。";
const REFRESH_MS=1000;
const DATA_REVALIDATE_MS=5*60*1000;

const DESTINATION_DISPLAY={
  taka:{
    primary:"東光高岳北行",
    secondary:"小山高専入口経由"
  },
  joto:{
    primary:"小山運動公園行",
    secondary:"高専正門経由"
  }
};

const TIME_PATTERN=/^[0-9]{2}:[0-9]{2}$/;
const JST_PARTS_FORMATTER=new Intl.DateTimeFormat("en-US",{
  timeZone:"Asia/Tokyo",
  year:"numeric",
  month:"2-digit",
  day:"2-digit",
  hour:"2-digit",
  minute:"2-digit",
  second:"2-digit",
  hourCycle:"h23"
});
const REVISION_EN_FORMATTER=new Intl.DateTimeFormat("en-US",{
  timeZone:"Asia/Tokyo",
  year:"numeric",
  month:"long",
  day:"numeric"
});

const clockRoot=document.querySelector("#clock");
const todayRoot=document.querySelector("#today");
const departuresRoot=document.querySelector("#departures");
const noticeRoot=document.querySelector("#notice-text");
const noticeCopy=document.querySelector("#notice-text-copy");
const noticeTrack=document.querySelector("#notice-track");
const revisionRoot=document.querySelector("#revision");
const boardStatusRoot=document.querySelector("#board-status");
let timetableData=null;
let sortedTrips=[];
let holidays=new Set();
let lastDataRequestAt=0;
let dataRefreshInFlight=null;
let lastDeparturesKey="";
let lastAnnounced="";

main().catch(error=>{
  console.error(error);
  renderError("発車時刻を読み込めませんでした。再読み込みしてください。",true);
});

async function main(){
  window.setInterval(update,REFRESH_MS);
  const onResume=()=>{
    if(document.hidden) return;
    update();
    revalidateData().catch(error=>console.error("Timetable revalidation failed",error));
  };
  document.addEventListener("visibilitychange",onResume);
  window.addEventListener("pageshow",onResume);
  window.addEventListener("resize",updateNoticeSpeed);
  updateNoticeSpeed();

  try{
    await revalidateData(true);
  }catch(error){
    console.error(error);
    renderError("発車時刻を読み込めませんでした。通信状況を確認して再読み込みしてください。",true);
  }
}

async function revalidateData(force=false){
  if(dataRefreshInFlight) return dataRefreshInFlight;
  if(!force&&Date.now()-lastDataRequestAt<DATA_REVALIDATE_MS) return;

  const request=(async()=>{
    const loaded=await loadData();
    if(!Array.isArray(loaded?.[direction])) throw new Error("Invalid timetable data");
    if(loaded[direction].some(trip=>!TIME_PATTERN.test(String(trip?.display_time??"")))){
      throw new Error("Invalid display_time");
    }

    const trips=loaded[direction]
      .slice()
      .sort((a,b)=>toMinutes(a.display_time)-toMinutes(b.display_time));
    timetableData=loaded;
    sortedTrips=trips;
    holidays=new Set(loaded.public_holidays??[]);
    lastDataRequestAt=Date.now();

    if(loaded.effective_from){
      revisionRoot.textContent=formatRevision(loaded.effective_from);
    }
    lastDeparturesKey="";
    update();
  })();

  dataRefreshInFlight=request;
  try{
    await request;
  }finally{
    dataRefreshInFlight=null;
  }
}

async function loadData(){
  const controller=new AbortController();
  const timeout=window.setTimeout(()=>controller.abort(),8000);

  try{
    const response=await fetch(DATA_URL,{cache:"no-store",signal:controller.signal});
    if(!response.ok) throw new Error(String(response.status));
    return await response.json();
  }finally{
    window.clearTimeout(timeout);
  }
}

function update(){
  const now=getJstParts(new Date());
  renderClock(now);
  renderNotice(now);

  if(!timetableData) return;
  const key=[now.year,now.month,now.day,now.hour,now.minute].join("-");
  if(key===lastDeparturesKey) return;
  lastDeparturesKey=key;
  renderDepartures(now);
}

function getJstParts(date){
  const parts={};
  for(const part of JST_PARTS_FORMATTER.formatToParts(date)){
    if(part.type!=="literal") parts[part.type]=part.value;
  }

  return {
    year:Number(parts.year),
    month:Number(parts.month),
    day:Number(parts.day),
    hour:Number(parts.hour),
    minute:Number(parts.minute),
    second:Number(parts.second)
  };
}

function addDays(base,offset){
  const date=new Date(Date.UTC(base.year,base.month-1,base.day+offset));
  return {
    year:date.getUTCFullYear(),
    month:date.getUTCMonth()+1,
    day:date.getUTCDate(),
    weekday:date.getUTCDay()
  };
}

function dateKey(date){
  return [
    String(date.year).padStart(4,"0"),
    String(date.month).padStart(2,"0"),
    String(date.day).padStart(2,"0")
  ].join("-");
}

function renderClock(now){
  const hh=String(now.hour).padStart(2,"0");
  const mm=String(now.minute).padStart(2,"0");
  const ss=String(now.second).padStart(2,"0");
  const currentDate=addDays(now,0);
  const weekday=["日","月","火","水","木","金","土"][currentDate.weekday];

  clockRoot.textContent=hh+":"+mm+":"+ss;
  clockRoot.dateTime=dateKey(currentDate)+"T"+hh+":"+mm+":"+ss+"+09:00";
  todayRoot.textContent=now.year+"/"+String(now.month).padStart(2,"0")+"/"+String(now.day).padStart(2,"0")+" ("+weekday+")";
}

function renderNotice(now){
  const current=dateKey(addDays(now,0));
  const effective=timetableData?.effective_from;
  const isPreview=Boolean(effective&&current<effective);

  const normalText=direction==="K2S"
    ?"正門出発目安は各停留所の時刻と徒歩時間から算出した参考時刻です。　Gate departure times are estimates including walking time."
    :"時刻表に基づく案内です。実際の運行状況は反映していません。　Based on the timetable. Real-time service information is not shown.";

  const text=(isPreview
    ?"プレビュー表示："+formatRevision(effective)+"の時刻表に基づきます。　Preview: Based on the timetable revised on "+formatRevisionEnglish(effective)+"."
    :normalText)+"　"+SOURCE_NOTICE;

  noticeTrack.classList.toggle("preview",isPreview);

  if(noticeRoot.textContent!==text){
    noticeRoot.textContent=text;
    noticeCopy.textContent=text;
    updateNoticeSpeed();
  }
}

function updateNoticeSpeed(){
  window.requestAnimationFrame(()=>{
    const copyWidth=noticeRoot.getBoundingClientRect().width;
    const styles=getComputedStyle(noticeTrack);
    const gap=parseFloat(styles.columnGap)||48;
    const pixelsPerSecond=42;
    const duration=Math.max(12,(copyWidth+gap)/pixelsPerSecond);
    noticeTrack.style.setProperty("--notice-duration",duration.toFixed(2)+"s");
  });
}

function renderDepartures(now){
  const upcoming=findUpcoming(now);

  if(!upcoming.length){
    renderError("案内できる便がありません。");
    return;
  }

  const nextTime=upcoming[0].trip.display_time;
  if(boardStatusRoot&&nextTime!==lastAnnounced){
    lastAnnounced=nextTime;
    boardStatusRoot.textContent="次の発車は"+nextTime+"です";
  }

  const fragment=document.createDocumentFragment();
  for(const item of upcoming){
    fragment.append(createDepartureRow(item));
  }
  departuresRoot.replaceChildren(fragment);
}

function findUpcoming(now){
  const results=[];
  const currentMinutes=now.hour*60+now.minute;

  for(let offset=0;offset<14&&results.length<MAX_ROWS;offset++){
    const serviceDate=addDays(now,offset);

    for(const trip of sortedTrips){
      if(!runsOnDate(trip,serviceDate)) continue;

      const departureMinutes=toMinutes(trip.display_time);
      if(offset===0&&departureMinutes<currentMinutes) continue;

      results.push({
        trip,
        serviceDate,
        dayOffset:offset,
        departureMinutes
      });

      if(results.length>=MAX_ROWS) break;
    }
  }

  return results;
}

function runsOnDate(trip,date){
  const calendar=timetableData?.calendars?.[trip.calendar_id];
  if(!calendar) return false;

  const weekday=date.weekday===0?7:date.weekday;
  if(Array.isArray(calendar.weekdays)&&!calendar.weekdays.includes(weekday)) return false;

  const monthDay=String(date.month).padStart(2,"0")+"-"+String(date.day).padStart(2,"0");
  if(Array.isArray(calendar.excluded_month_days)&&calendar.excluded_month_days.includes(monthDay)) return false;

  if(calendar.public_holidays===false&&holidays.has(dateKey(date))) return false;

  return true;
}

function createDepartureRow(item){
  const {trip,serviceDate,dayOffset}=item;
  const route=timetableData.routes?.[trip.route_id]??{};
  const stop=timetableData.stops?.[trip.college_stop_id]??{};

  const row=document.createElement("article");
  row.className="departure-row";
  row.setAttribute("aria-label",[
    route.name??trip.route_id,
    stop.name??trip.college_stop_id,
    trip.display_time
  ].join("、"));

  const routeCell=document.createElement("div");
  routeCell.className="departure-cell route-cell";

  const badge=document.createElement("div");
  badge.className="route-badge";
  badge.dataset.route=trip.route_id;

  const number=document.createElement("span");
  number.className="route-number";
  number.textContent=route.number??"";

  const name=document.createElement("span");
  name.className="route-name";
  name.textContent=route.name??trip.route_id;

  badge.append(number,name);
  routeCell.append(badge);

  const middle=getMiddleDisplay(trip,stop);

  const stopCell=document.createElement("div");
  stopCell.className="departure-cell stop-cell";

  const stopName=document.createElement("span");
  stopName.className="stop-name";
  stopName.textContent=middle.primary;
  stopCell.append(stopName);

  if(middle.secondary){
    const stopNote=document.createElement("span");
    stopNote.className="stop-note";
    stopNote.textContent=middle.secondary;
    stopCell.append(stopNote);
  }

  const timeCell=document.createElement("div");
  timeCell.className="departure-cell time-cell";

  if(dayOffset>0){
    const dayMark=document.createElement("span");
    dayMark.className="next-day-mark";
    dayMark.textContent=dayOffset===1?"明日":serviceDate.month+"/"+serviceDate.day;
    timeCell.append(dayMark);
  }

  const time=document.createElement("time");
  time.dateTime=dateKey(serviceDate)+"T"+trip.display_time+":00+09:00";
  time.textContent=trip.display_time;
  timeCell.append(time);

  row.append(routeCell,stopCell,timeCell);
  return row;
}

function getMiddleDisplay(trip,stop){
  if(direction==="K2S"){
    const boardingTime=trip.stop_calls?.find(call=>call.stop_id===trip.college_stop_id)?.time??trip.display_time;
    const walk=Number(trip.walk_minutes??stop.walk_minutes??0);
    return {
      primary:stop.name??trip.college_stop_id,
      secondary:walk>0
        ?"バス "+boardingTime+"・正門から徒歩約"+walk+"分"
        :"バス "+boardingTime
    };
  }

  if(trip.route_id==="kuwa"){
    const loop=trip.loop_direction==="right"?"右回り":"左回り";
    const via=stop.name??trip.college_stop_id;
    const walk=Number(trip.walk_minutes??stop.walk_minutes??0);
    return {
      primary:loop,
      secondary:walk>0
        ?via+"で降車・徒歩約"+walk+"分"
        :via+"で降車"
    };
  }

  return DESTINATION_DISPLAY[trip.route_id]??{
    primary:stop.name??trip.college_stop_id,
    secondary:""
  };
}

function toMinutes(value){
  const [hour,minute]=String(value).split(":").map(Number);
  return hour*60+minute;
}

function formatRevision(value){
  const [year,month,day]=String(value).split("-").map(Number);
  return year+"年"+month+"月"+day+"日改正";
}

function formatRevisionEnglish(value){
  const [year,month,day]=String(value).split("-").map(Number);
  return REVISION_EN_FORMATTER.format(new Date(Date.UTC(year,month-1,day)));
}

function renderError(message,retryable=false){
  const paragraph=document.createElement("div");
  paragraph.className="empty-message";
  paragraph.textContent=message;

  if(!retryable){
    departuresRoot.replaceChildren(paragraph);
    return;
  }

  const retry=document.createElement("button");
  retry.type="button";
  retry.className="retry-button";
  retry.textContent="再読み込み";
  retry.addEventListener("click",()=>{
    retry.disabled=true;
    revalidateData(true).catch(error=>{
      console.error(error);
      renderError(message,true);
    });
  });

  departuresRoot.replaceChildren(paragraph,retry);
}


