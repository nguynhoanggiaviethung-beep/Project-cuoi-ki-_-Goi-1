(() => {
  const profiles = {
    FPT: { name: 'Công ty Cổ phần FPT', sector: 'Công nghệ thông tin' },
    HPG: { name: 'Công ty Cổ phần Tập đoàn Hòa Phát', sector: 'Thép và công nghiệp' },
    VPB: { name: 'Ngân hàng TMCP Việt Nam Thịnh Vượng', sector: 'Ngân hàng' }
  };
  const colors = ['#008A45', '#E2231A', '#68A92E', '#A7BF36', '#00592E'];
  const routeOrder = ['overview','watchlist','detail','rankings','methodology','guide','intro'];
  let marketHistoryCache=null,marketHistoryFetchedAt=0,marketHistoryCacheKey='',savedLeadersCache=null,savedLeadersCacheKey='',savedLeadersFetchedAt=0;
  let turnoverMetric='value',turnoverPayload=null,turnoverResizeObserver=null,turnoverSignature='';
  let marketLiquidityPayload=null,marketLiquidityFetchedAt=0,marketLiquidityBoard='',marketLiquidityResizeObserver=null,marketLiquiditySignature='';
  const marketLiquidityPayloadCache=new Map();
  const marketLiquidityBaselineCache=new Map(),marketLiquidityBaselineRequests=new Map(),marketLiquidityBaselineRetryAfter=new Map();
  const tradeTapeCache=new Map(),tradeTapeRequests=new Map();
  const chartHistoryMode={spread:false,depth:false};
  const spreadProfileCache=new Map();let spreadProfileRequestId=0;
  let symbolsCache=null,symbolsFetchedAt=0,securitiesDirectory=[],detailSearchDirty=false,overviewSymbolOptionsReady=false;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const sourceName = (s) => String(s||'').toLowerCase()==='live'?'Trực tiếp (LIVE) · SSI FastConnect':String(s||'').toLowerCase()==='ssi'?'Dữ liệu SSI đã lưu':'Mô phỏng (DEMO)';
  const statusName = (s) => ({connected:'Đã kết nối (connected)',connecting:'Đang kết nối (connecting)',reconnecting:'Đang kết nối lại (reconnecting)',disconnected:'Đã ngắt kết nối (disconnected)',error:'Có lỗi (error)',stopped:'Đã dừng (stopped)',valid:'Hợp lệ (valid)',invalid:'Không hợp lệ (invalid)',full:'Đủ lượng hiển thị (full)',partial:'Khớp một phần (partial)',active:'Đang có hiệu lực (active)',resolved:'Đã xử lý (resolved)',high:'Cao (high)',medium:'Trung bình (medium)',low:'Thấp (low)'}[String(s||'').toLowerCase()]||s||'—');
  const alertName = (s) => ({spread_widening:'Chênh lệch giá mua – bán nới rộng (spread widening)',depth_drop:'Độ sâu sổ lệnh suy giảm (depth drop)',combined_liquidity_stress:'Căng thẳng thanh khoản kết hợp (combined liquidity stress)',strong_queue_imbalance:'Mất cân bằng khối lượng chờ mạnh (strong queue imbalance)',stale_data:'Dữ liệu quá hạn (stale data)'}[s]||s||'—');
  const localizeTheory = (s) => String(s||'').replaceAll('Bid–ask spread','Chênh lệch giá mua – bán (bid–ask spread)').replaceAll('quoted spread','chênh lệch theo báo giá (quoted spread)').replaceAll('mid-price','giá giữa (mid-price)').replaceAll('effective spread','chênh lệch thực tế (effective spread)').replaceAll('Depth top 3','Độ sâu ba mức giá đầu (top-3 depth)').replaceAll('depth value','giá trị độ sâu (depth value)').replaceAll('Queue imbalance','Mất cân bằng khối lượng chờ (queue imbalance)').replaceAll('queue imbalance','mất cân bằng khối lượng chờ (queue imbalance)').replaceAll('order-flow imbalance','mất cân bằng dòng lệnh (order-flow imbalance)').replaceAll('snapshot','ảnh chụp dữ liệu (snapshot)').replaceAll('Baseline','Mốc tham chiếu (baseline)').replaceAll('baseline','mốc tham chiếu (baseline)').replaceAll('percentile','phân vị (percentile)').replaceAll('payload','gói dữ liệu (payload)').replaceAll('timestamp','mốc thời gian (timestamp)');
  const num = (v, n=2) => v == null || !Number.isFinite(Number(v)) ? '—' : Number(v).toLocaleString('vi-VN',{maximumFractionDigits:n});
  const overviewDataStore = window.SLIOverviewStore = {
    filters:{symbol:'__all__',dateFrom:'',dateTo:'',preset:'30s',chartWindow:60},
    historical:{},realtime:{},status:{},bounds:null,boundsFetchedAt:0,boundsPromise:null,cache:new Map(),inflight:new Map(),filterKey:'',generation:0
  };
  function overviewFilterKey(){const f=overviewDataStore.filters;return [f.symbol,f.dateFrom,f.dateTo,f.preset,f.chartWindow,f.board].join('|');}
  function overviewSourceKey(url){if(url.includes('/api/market-turnover')||url.includes('/api/market-breadth?')||url.includes('/api/market-leaders')||url.includes('/api/price-history')||url.includes('/api/market-history-range')||url.includes('/api/symbols')||url.includes('/api/market-depth')||url.includes('/api/intraday-profile')||url.includes('/api/liquidity-map')||url.includes('/api/market-liquidity-baseline'))return 'historical';if(url.includes('/api/market-liquidity-intraday')||url.includes('/api/market-breadth-intraday')||url.includes('/api/overview')||url.includes('/api/trades')||url.includes('/api/rankings')||url.includes('/api/status'))return 'realtime';return 'other';}
  function overviewWidgetNodes(url){if(url.includes('/api/market-liquidity-intraday')||url.includes('/api/market-liquidity-baseline'))return ['#market-liquidity-chart'];if(url.includes('/api/market-turnover'))return ['#market-turnover-chart'];if(url.includes('/api/market-depth'))return ['#depth-chart'];if(url.includes('/api/liquidity-map'))return ['#liquidity-map'];if(url.includes('/api/trades'))return ['#live-trade-tape'];if(url.includes('/api/rankings'))return ['#overview-ranking'];if(url.includes('/api/intraday-profile'))return ['#intraday-profile'];if(url.includes('/api/market-leaders'))return ['#spread-compare','#coverage-chart'];if(url.includes('/api/market-breadth'))return ['#spread-chart','#imbalance-chart'];if(url.includes('/api/overview'))return ['#spread-chart','#overview-data-context'];return [];}
  function setOverviewWidgetState(url,state,message=''){for(const selector of overviewWidgetNodes(url)){const node=document.querySelector(selector);if(!node)continue;node.dataset.widgetState=state;node.setAttribute('aria-busy',String(state==='loading'));let stale=node.querySelector(':scope > .widget-stale-badge');if(state==='stale'){if(!stale){stale=document.createElement('span');stale.className='widget-stale-badge';stale.setAttribute('role','status');stale.textContent='Chưa làm mới được · đang giữ dữ liệu đã tải';node.appendChild(stale);}node.setAttribute('aria-description','Đang hiển thị dữ liệu SSI đã tải gần nhất; lượt làm mới mới nhất chưa thành công.');}else{stale?.remove();node.removeAttribute('aria-description');}if(state==='loading'&&!node.dataset.widgetReady)node.innerHTML='<div class="widget-skeleton" aria-label="Đang tải dữ liệu"></div>';else if(state==='empty'&&!node.dataset.widgetReady)node.innerHTML='<div class="empty-state">'+esc(message||'Chưa có dữ liệu SSI trong phạm vi đã chọn.')+'</div>';else if(state==='error'&&!node.dataset.widgetReady)node.innerHTML='<div class="empty-state research-retry"><span>Khối này chưa tải được dữ liệu SSI.</span><button type="button" class="button button-secondary" data-retry-overview>Thử lại</button></div>';}}
  async function call(url,options={}){
    const historicalRoute=/^\/api\/(market-turnover|price-history|market-leaders|market-history-range)(?:\?|$)/.test(url)||/^\/api\/market-breadth(?:\?|$)/.test(url),
      intradayProfileRoute=/^\/api\/intraday-profile(?:\?|$)/.test(url),
      marketLiquidityRoute=/^\/api\/market-liquidity-intraday(?:\?|$)/.test(url),
      heavyAggregateRoute=/^\/api\/(market-depth|liquidity-map|rankings|intraday-profile|market-liquidity-intraday|market-liquidity-baseline)/.test(url),
      overviewReadModelRoute=/^\/api\/overview(?:\?|$)/.test(url),
      requestTimeout=intradayProfileRoute||marketLiquidityRoute?30000:historicalRoute||heavyAggregateRoute?15000:overviewReadModelRoute?8000:8000;
    const fetchOptions={...options};delete fetchOptions.noStore;
    const isOverview=window.sliRoute==='overview'&&!options.noStore;
    if(!isOverview){const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),requestTimeout);try{const r=await fetch(url,{...fetchOptions,signal:options.signal||controller.signal});if(!r.ok)throw Error('HTTP '+r.status);return await r.json();}finally{clearTimeout(timeout);}}
    const currentKey=overviewFilterKey();
    if(overviewDataStore.filterKey&&overviewDataStore.filterKey!==currentKey){for(const entry of overviewDataStore.inflight.values())entry.controller.abort();overviewDataStore.inflight.clear();overviewDataStore.generation++;}
    overviewDataStore.filterKey=currentKey;
    const key=url,now=Date.now(),previous=overviewDataStore.cache.get(key),ttl=overviewSourceKey(url)==='historical'?60000:2500;
    if(previous&&now-previous.at<ttl){overviewDataStore.status[key]={state:'ready',at:previous.at};return previous.data;}
    if(overviewDataStore.inflight.has(key))return overviewDataStore.inflight.get(key).promise;
    const controller=new AbortController(),generation=overviewDataStore.generation,group=overviewSourceKey(url);overviewDataStore.status[key]={state:'loading',previous:previous?.data||null};setOverviewWidgetState(url,'loading');
    const promise=(async()=>{const timeout=setTimeout(()=>controller.abort(),requestTimeout);try{const response=await fetch(url,{...fetchOptions,signal:controller.signal,cache:'no-store'});if(!response.ok)throw Error('HTTP '+response.status);const data=await response.json();if(generation!==overviewDataStore.generation)throw new DOMException('Đã hủy yêu cầu cũ','AbortError');overviewDataStore.cache.set(key,{data,at:Date.now()});overviewDataStore[group][key]=data;const empty=(Array.isArray(data.rows)&&!data.rows.length)||(Array.isArray(data.trades)&&!data.trades.length)||(Array.isArray(data.profile)&&!data.profile.length)||(Array.isArray(data.points)&&!data.points.length);overviewDataStore.status[key]={state:empty?'empty':'ready',at:Date.now()};setOverviewWidgetState(url,empty?'empty':'ready',data.message||data.note);for(const selector of overviewWidgetNodes(url)){const node=document.querySelector(selector);if(node)node.dataset.widgetReady='1';}if(url.includes('/api/status'))overviewDataStore.realtime.status=data;if(url.includes('/api/trades'))overviewDataStore.realtime.trades=data;if(url.includes('/api/overview'))overviewDataStore.realtime.quotes=data;return data;}catch(error){overviewDataStore.status[key]={state:error.name==='AbortError'?'loading':'error',error:error.message,previous:previous?.data||null};setOverviewWidgetState(url,previous?'stale':'error');if(previous)return previous.data;throw error;}finally{clearTimeout(timeout);overviewDataStore.inflight.delete(key);}})();
    overviewDataStore.inflight.set(key,{controller,promise});return promise;
  }
  let depthPayload=null,depthObserver=null,depthHoverIndex=-1;
  function renderOverviewDepth(){
    const host=document.querySelector('#depth-chart'),label=document.querySelector('#depth-session-label'),tip=document.querySelector('#depth-tooltip');
    if(!host||!depthPayload)return;
    const allRows=depthPayload.rows||[];
    // Keep the SVG interactive layer small even when the user requests many sessions.
    // Two hit targets are drawn per row, so 250 rows cap the chart at 500 hit targets.
    const rows=sampleChartRows(allRows,250,r=>Math.max(Number(r.bid_depth_value)||0,Number(r.ask_depth_value)||0));
    const marketState=depthPayload.meta?.state;
    if(label){const date=depthPayload.session_date?formatVnDate(depthPayload.session_date):'—',history=depthPayload.session_count?`${num(depthPayload.session_count,0)} phiên · `:'';label.textContent=depthPayload.history_fallback?`${history}Chưa đủ bar phiên hiện tại · đang xem phiên SSI đã lưu ${date}`:marketState==='IN_SESSION'&&depthPayload.session_date===depthPayload.meta?.session_date?`${history}Trong phiên ${date} · dữ liệu đến ${String(depthPayload.as_of||'').slice(11,16)}`:marketState==='IN_SESSION'?`${history}Chưa có bar hôm nay · phiên gần nhất ${date}`:marketState==='LUNCH_BREAK'&&depthPayload.session_date===depthPayload.meta?.session_date?`${history}Nghỉ trưa · dữ liệu đến 11:30`:`${history}Phiên mới nhất ${date} · đã đóng cửa`;}
    const panelCount=document.querySelector('#depth-panel-count');if(panelCount)panelCount.textContent=`N3: ${num(depthPayload.panel_symbols||0,0)} mã${depthPayload.coverage_relaxed?' · nới ngưỡng phủ':''}`;
    if(!rows.length){host.style.height='120px';host.innerHTML=`<div class="depth-empty">${esc(depthPayload.message||'Chưa có dữ liệu độ sâu đã lưu. Vui lòng kiểm tra trạng thái bộ thu thập.')}</div>`;return;}
    host.style.height='278px';
    const width=Math.max(300,host.clientWidth),height=278,pad={l:66,r:16,t:26,b:38};
    let maxValue=0;for(const row of allRows)maxValue=Math.max(maxValue,Number(row.bid_depth_value)||0,Number(row.ask_depth_value)||0);
    const divisor=maxValue>=1e9?1e9:1e6,unit=divisor===1e9?'tỷ đồng':'triệu đồng';
    const absMax=Math.max(.01,maxValue/divisor),rawStep=absMax/4,power=10**Math.floor(Math.log10(rawStep)),fraction=rawStep/power;
    const step=(fraction<=1?1:fraction<=2?2:fraction<=5?5:10)*power,axisMax=step*4,midY=pad.t+(height-pad.t-pad.b)/2,half=(height-pad.t-pad.b)/2;
    const x=i=>pad.l+(rows.length<=1?0:i*(width-pad.l-pad.r)/(rows.length-1));
    const y=v=>midY-(v/divisor/axisMax)*half;
    const axis=[];for(let i=-4;i<=4;i++){const val=i*axisMax/4,yy=midY-(val/axisMax)*half;axis.push(`<line x1="${pad.l}" y1="${yy}" x2="${width-pad.r}" y2="${yy}" class="depth-grid"/><text x="${pad.l-9}" y="${yy+4}" text-anchor="end">${num(Math.abs(val),1)}</text>`)}
    const splitSegments=(key,sign)=>{let seg=[],out=[];rows.forEach((r,i)=>{if(i&&new Date(rows[i].minute)-new Date(rows[i-1].minute)>90_000){if(seg.length)out.push(seg);seg=[];}const v=Number(r[key]);if(Number.isFinite(v))seg.push({x:x(i),y:y(sign*v),i});else if(seg.length){out.push(seg);seg=[];}});if(seg.length)out.push(seg);return out;};
    const area=(segments,base,cls)=>segments.map(seg=>`<path class="${cls}" d="M${seg[0].x},${base} ${seg.map(p=>`L${p.x},${p.y}`).join(' ')} L${seg.at(-1).x},${base} Z"/>`).join('');
    const paths=(segments,cls)=>segments.map(seg=>`<path class="${cls}" d="${seg.map((p,i)=>`${i?'L':'M'}${p.x},${p.y}`).join(' ')}"/>`).join('');
    const bid=splitSegments('bid_depth_value',1),ask=splitSegments('ask_depth_value',-1),labelCount=Math.min(width<420?3:width<760?5:7,rows.length),labelIndices=labelCount===1?[0]:Array.from({length:labelCount},(_,i)=>Math.round(i*(rows.length-1)/(labelCount-1)));
    host.innerHTML=`<svg class="depth-svg" width="${width}" height="${height}" style="width:${width}px;height:${height}px" aria-label="Độ sâu mua dương phía trên và độ sâu bán âm phía dưới trục không; số trên trục là độ lớn tuyệt đối"><g>${axis.join('')}<line x1="${pad.l}" y1="${midY}" x2="${width-pad.r}" y2="${midY}" class="depth-zero"/>${area(bid,midY,'depth-bid-area')}${area(ask,midY,'depth-ask-area')}${paths(bid,'depth-bid-line')}${paths(ask,'depth-ask-line')}${labelIndices.map((i,index)=>{const rawMinute=String(rows[i].minute||''),tick=depthPayload.session_count>1?formatVnDate(rawMinute.slice(0,10)):(rawMinute.match(/(?:T|\s)(\d{2}:\d{2})/)?.[1]||axisTickTime(rows[i],index===0?0:index===labelIndices.length-1?2:1));return `<text x="${x(i)}" y="${height-12}" text-anchor="${i===0?'start':i===rows.length-1?'end':'middle'}">${esc(tick)}</text>`;}).join('')}<text x="${pad.l}" y="18" class="depth-unit">${esc(unit)} · phía trên: mua (+) · phía dưới: bán (−)</text>${rows.flatMap((r,i)=>[r.bid_depth_value!=null&&Number.isFinite(Number(r.bid_depth_value))?`<circle class="depth-hit" data-i="${i}" data-side="bid" cx="${x(i)}" cy="${y(Number(r.bid_depth_value))}" r="7"/>`:'' ,r.ask_depth_value!=null&&Number.isFinite(Number(r.ask_depth_value))?`<circle class="depth-hit" data-i="${i}" data-side="ask" cx="${x(i)}" cy="${y(-Number(r.ask_depth_value))}" r="7"/>`:'' ]).join('')}</g></svg>`;
    host.querySelectorAll('.depth-hit').forEach(dot=>{const show=e=>{const i=Number(dot.dataset.i),r=rows[i],side=dot.dataset.side,rect=host.getBoundingClientRect();if(tip){tip.hidden=false;const sideLabel=side==='bid'?'Độ sâu mua (bid)':'Độ sâu bán (ask)',value=side==='bid'?r.bid_depth_value:r.ask_depth_value;tip.innerHTML=`<b>${esc(axisTime({minute:r.minute}))}</b><span>${sideLabel}: ${num(Number(value)/divisor,3)} ${esc(unit)}</span><span>${num(r.symbols_count,0)} mã tham gia</span>`;const cx=e.clientX??rect.left+x(i),cy=e.clientY??rect.top+(side==='bid'?y(Number(value)):y(-Number(value)));tip.style.left=`${Math.min(window.innerWidth-270,cx+12)}px`;tip.style.top=`${Math.max(8,cy-80)}px`;}};dot.addEventListener('pointerenter',show);dot.addEventListener('pointermove',show);dot.addEventListener('pointerleave',()=>{if(tip)tip.hidden=true;});});
  }
  async function loadOverviewDepth(windowMinutes){
    const host=document.querySelector('#depth-chart');if(!host)return;
    try{const range=overviewDateParams(),latestQuery=completedSessionQuery(latestCompletedOverviewDate()),historyQuery=chartHistoryMode.depth?(range.query||latestQuery):latestQuery;if(!historyQuery&&!chartHistoryMode.depth){host.style.height='120px';host.innerHTML='<div class="depth-empty">Chưa xác định được phiên SSI đã hoàn tất gần nhất.</div>';return;}depthPayload=await call(`/api/market-depth?window_minutes=${Number(windowMinutes||overviewDataStore.filters.chartWindow||60)}&source=ssi${historyQuery}`);if(!chartHistoryMode.depth&&!depthPayload.rows?.length){const fallback=await call('/api/market-depth?window_minutes=390&source=ssi');if(fallback.rows?.length)depthPayload=fallback;}renderOverviewDepth();
      if(depthObserver)depthObserver.disconnect();depthObserver=new ResizeObserver(()=>renderOverviewDepth());depthObserver.observe(host);
    }catch(_){host.style.height='120px';host.innerHTML='<div class="depth-empty">Chưa tải được dữ liệu độ sâu. Vui lòng thử tải lại khối này.</div>';}
  }
  function renderOrderbookLadder(book, stamp, state){
    const target=document.querySelector('#orderbook');if(!target)return;
    if(!book){target.innerHTML='<div class="empty-state">Chưa có sổ lệnh đã lưu cho mã này.</div>';return;}
    const max=Math.max(1,...[1,2,3].flatMap(i=>[Number(book[`bid_volume_${i}`])||0,Number(book[`ask_volume_${i}`])||0]));
    const mid=(Number(book.bid_price_1)+Number(book.ask_price_1))/2;
    const used=new Set((book.__fills||[]).map(item=>`${item.side}:${Number(item.level_price)}`));
    target.innerHTML=`<div class="book-ladder"><div class="book-ladder-head"><span>Khối lượng mua</span><span>Giá mua</span><span>Giá bán</span><span>Khối lượng bán</span></div>${[1,2,3].map(i=>{const bq=Number(book[`bid_volume_${i}`])||0,aq=Number(book[`ask_volume_${i}`])||0,bp=Number(book[`bid_price_${i}`])||0,ap=Number(book[`ask_price_${i}`])||0;return `<div class="book-ladder-row"><div class="book-size bid-size${used.has(`sell:${bp}`)?' consumed':''}"><span style="width:${100*bq/max}%"></span><b>${num(bq,0)}</b></div><strong class="book-price bid-price${used.has(`sell:${bp}`)?' consumed-price':''}">${num(bp,0)}</strong><strong class="book-price ask-price${used.has(`buy:${ap}`)?' consumed-price':''}">${num(ap,0)}</strong><div class="book-size ask-size${used.has(`buy:${ap}`)?' consumed':''}"><span style="width:${100*aq/max}%"></span><b>${num(aq,0)}</b></div></div>`;}).join('')}<div class="book-ladder-summary"><span>Chênh lệch mua – bán: ${num(book.spread_bps,2)} bps · ${num(book.spread_ticks,0)} bước giá</span><span>Giá giữa: ${num(mid,2)}</span></div><small>${state==='outside_session'?'Sổ lệnh cuối phiên · ':''}${esc(stamp||'')}</small></div>`;
  }
  function renderCumulativeDepthCurve(host,curve){
    if(!host)return;const bid=curve?.bid||[],ask=curve?.ask||[],all=[...bid,...ask];
    if(!all.length){host.innerHTML='<div class="empty-state">Chưa có mức giá và khối lượng để lập đường độ sâu tích lũy.</div>';return;}
    const w=Math.max(300,host.clientWidth),h=Math.max(220,host.clientHeight||250),p={l:62,r:14,t:20,b:36};
    const minPrice=Math.min(...all.map(d=>d.price)),maxPrice=Math.max(...all.map(d=>d.price)),maxVolume=Math.max(...all.map(d=>d.cumulative_volume),1),mid=(Number(bid.at(-1)?.price)+Number(ask[0]?.price))/2;
    const x=v=>p.l+(Number(v)-minPrice)/(maxPrice-minPrice||1)*(w-p.l-p.r),y=v=>h-p.b-Number(v)/maxVolume*(h-p.t-p.b);
    const stepPath=points=>{if(!points.length)return '';let path=`M${x(points[0].price)},${y(points[0].cumulative_volume)}`;for(let i=1;i<points.length;i++)path+=` H${x(points[i].price)} V${y(points[i].cumulative_volume)}`;return path;};
    const grids=Array.from({length:5},(_,i)=>{const value=maxVolume*i/4,yy=y(value);return `<line x1="${p.l}" x2="${w-p.r}" y1="${yy}" y2="${yy}" class="depth-grid"/><text x="${p.l-8}" y="${yy+4}" text-anchor="end">${num(value,0)}</text>`}).join('');
    host.innerHTML=`<svg class="depth-svg cumulative-depth-svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Độ sâu tích lũy theo giá; ${curve.levels_used} mức giá được dùng">${grids}<path d="${stepPath(bid)}" class="depth-bid-line"/><path d="${stepPath(ask)}" class="depth-ask-line"/><line x1="${x(mid)}" x2="${x(mid)}" y1="${p.t}" y2="${h-p.b}" class="depth-zero" stroke-dasharray="4 4"/><text x="${p.l}" y="13" class="depth-unit">Khối lượng tích lũy · cổ phiếu · ${curve.levels_used} mức</text><text x="${p.l}" y="${h-9}" text-anchor="start">${num(minPrice,0)}</text><text x="${x(mid)}" y="${h-9}" text-anchor="middle">${num(mid,0)} · giá giữa</text><text x="${w-p.r}" y="${h-9}" text-anchor="end">${num(maxPrice,0)}</text></svg>`;
  }
  const baseRankings=window.loadRankings,baseMethodology=window.loadMethodology;
  const enhanceWatchButtons=()=>window.watchAddQuickButtons?.();
  const enhancedRankings=async()=>{await baseRankings?.();enhanceWatchButtons();},enhancedMethodology=()=>baseMethodology?.();

  function setupMarketBackground() {
    if (document.querySelector('#market-video-background')) return;
    const video = document.createElement('video');
    video.id = 'market-video-background';
    video.setAttribute('aria-hidden', 'true');
    video.setAttribute('playsinline', '');
    // The background is a 74 MB local video. Do not make the browser preload
    // the entire file while it is also rendering the dashboard and charts.
    // Keep the animated look, but let the browser fetch metadata before play.
    const saveData = Boolean(navigator.connection?.saveData);
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    video.muted = true; video.loop = true; video.autoplay = false; video.preload = 'metadata';
    video.src = '/assets/assets/stock-market-background.mp4';
    document.body.prepend(video);
    const shade = document.createElement('div');
    shade.id = 'market-video-shade'; shade.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(shade, video.nextSibling);
    const startVideo = () => {
      if (saveData || reducedMotion.matches || document.visibilityState !== 'visible') return;
      video.play().catch(() => {});
    };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') { video.pause(); return; }
      startVideo();
    });
    // Ranking is a table-first view; stop decoding the large animated backdrop
    // while it is open so the browser can spend its rendering budget on the UI.
    document.addEventListener('sli-route-start', event => {
      if (event.detail?.route === 'rankings') video.pause();
      else if (document.visibilityState === 'visible') startVideo();
    });
    if (!reducedMotion.matches && !saveData) {
      // Let the dashboard render before decoding the background video.
      window.setTimeout(startVideo, 5000);
    }
  }

  function addBrandAndNavigation() {
    const header=document.querySelector('.app-header');
    if(header && !document.querySelector('.project-masthead')) header.insertAdjacentHTML('afterbegin','<div class="project-masthead"><span class="masthead-kicker">VI CẤU TRÚC THỊ TRƯỜNG · BẢNG ĐIỀU KHIỂN NGHIÊN CỨU</span><h1>Stock Liquidity Intelligence</h1><p>Đo lường và diễn giải thanh khoản niêm yết theo thời gian</p><p>Dành cho nhà đầu tư tự nghiên cứu thanh khoản; hỗ trợ quan sát, không đưa khuyến nghị mua bán.</p></div>');
    const nav=document.querySelector('.main-nav');
    if(nav && !document.querySelector('.swipe-hint')) nav.insertAdjacentHTML('afterend','<div class="swipe-hint">Vuốt ngang hoặc dùng phím Alt + ← / → để chuyển tab</div>');
    const overview=document.querySelector('#view-overview .content-grid');
    const overviewHeading=document.querySelector('#view-overview > .page-heading');
    const overviewFilters=document.querySelector('#view-overview .filter-bar');
    if(overviewFilters){
      const symbolSelect=document.querySelector('#overview-symbol');
      const windowSelect=overviewFilters.querySelector('#overview-limit');
      if(windowSelect&&!document.querySelector('#overview-limit-state')){
        const state=document.createElement('div');state.id='overview-limit-state';state.hidden=true;
        document.querySelector('#view-overview')?.appendChild(state);state.appendChild(windowSelect);
      }
      if(symbolSelect)symbolSelect.value='__all__';
      overviewFilters.remove();
    }
    if(overviewHeading&&!document.querySelector('#overview-history-controls')){
      const controls=document.createElement('section');controls.id='overview-history-controls';controls.className='overview-history-controls';controls.setAttribute('aria-label','Bộ lọc Tổng quan');
      controls.innerHTML=`<label class="overview-board-field"><span>Sàn</span><select id="overview-board"><option value="ALL">Toàn thị trường</option><option value="HOSE">HOSE</option><option value="HNX">HNX</option><option value="UPCOM">UPCoM</option></select></label>
        <div class="overview-source-group" role="group" aria-label="Cửa sổ biểu đồ snapshot"><span class="overview-source-label">Cửa sổ snapshot</span><button type="button" class="overview-source-button" data-overview-window-preset="30" aria-pressed="false">30 phút</button><button type="button" class="overview-source-button" data-overview-window-preset="60" aria-pressed="false">60 phút</button></div>
        <div class="overview-range-buttons" role="group" aria-label="Phạm vi phiên">
          <span class="overview-range-label">Phạm vi OHLC / độ rộng</span>
          <button type="button" data-overview-range="latest"><span id="overview-latest-label">Phiên gần nhất</span></button>
          <button type="button" data-overview-range="5s">5 phiên</button><button type="button" data-overview-range="10s">10 phiên</button><button type="button" data-overview-range="20s">20 phiên</button><button type="button" data-overview-range="30s">30 phiên</button><button type="button" data-overview-range="all">Tất cả</button>
          <button type="button" id="overview-custom-toggle" aria-expanded="false" aria-controls="overview-custom-range-popover">Tùy chọn</button>
        </div>
        <span id="overview-custom-range-chip" class="overview-custom-range-chip" hidden><span></span><button type="button" id="overview-clear-custom" aria-label="Bỏ khoảng ngày tùy chọn">×</button></span>
        <p id="overview-filter-note" class="overview-filter-note" role="status"></p>
        <button type="button" class="overview-filter-info" title="Sàn và phạm vi phiên lọc các biểu đồ OHLC/độ rộng. Cửa sổ phút được chỉnh ngay trên thẻ biểu đồ sổ lệnh." aria-label="Thông tin về bộ lọc Tổng quan">ⓘ</button>
        <div id="overview-custom-range-popover" class="overview-custom-range-popover" role="dialog" aria-labelledby="overview-custom-range-title" hidden>
          <div class="overview-custom-range-heading"><strong id="overview-custom-range-title">Chọn khoảng ngày</strong><button type="button" id="overview-custom-cancel" aria-label="Đóng">×</button></div>
          <div class="overview-custom-range-fields">
            <label><span>Từ ngày</span><input id="overview-history-from" type="text" inputmode="numeric" autocomplete="off" placeholder="dd/mm/yyyy" maxlength="10" aria-describedby="overview-from-error"></label>
            <label><span>Đến ngày</span><input id="overview-history-to" type="text" inputmode="numeric" autocomplete="off" placeholder="dd/mm/yyyy" maxlength="10" aria-describedby="overview-to-error"></label>
          </div>
          <small id="overview-from-error" class="filter-error" role="alert" hidden></small><small id="overview-to-error" class="filter-error" role="alert" hidden></small>
          <small id="overview-history-error" class="filter-error" role="alert" hidden></small>
          <div class="overview-custom-range-actions"><button type="button" id="overview-history-apply" class="button button-primary">Áp dụng khoảng này</button><button type="button" id="overview-custom-cancel-secondary" class="button button-secondary">Hủy</button></div>
        </div>`;
      overviewHeading.insertAdjacentElement('afterend',controls);
    }
    const overviewRangeControls=document.querySelector('#overview-history-controls');
    if(overviewRangeControls){
      const params=new URLSearchParams(location.search),preset=normalizeOverviewPreset(params.get('preset'));
      const board=document.querySelector('#overview-board');if(board)board.value=params.get('board')||'ALL';
      const symbol=document.querySelector('#overview-symbol');if(symbol&&params.get('symbol'))symbol.value=params.get('symbol');
      const windowSelect=document.querySelector('#overview-limit');if(windowSelect){const minutes=params.get('window');if(['30','60','390'].includes(minutes))windowSelect.value=minutes;overviewDataStore.filters.chartWindow=Number(windowSelect.value||60);}
      if(['latest','5s','10s','20s','30s','all'].includes(preset))setOverviewRange(preset);
      else if(params.get('from')||params.get('to')){setOverviewDateInput('#overview-history-from',params.get('from')||earliestStoredDate());setOverviewDateInput('#overview-history-to',params.get('to')||latestStoredDate());overviewDataStore.filters.preset='custom';overviewDataStore.filters.dateFrom=params.get('from')||'';overviewDataStore.filters.dateTo=params.get('to')||'';}
      else setOverviewRange('latest');
      const orderPanels=[['#spread-chart','spread'],['#depth-chart','depth'],['#imbalance-chart','imbalance']];
      for(const [selector,key] of orderPanels){
        const panel=document.querySelector(selector)?.closest('.panel'),heading=panel?.querySelector('.panel-heading');if(!heading)continue;
        let actions=heading.querySelector('.chart-header-actions,.depth-header-badges');if(!actions){actions=document.createElement('div');actions.className='chart-header-actions';heading.appendChild(actions);}
        const label=document.createElement('span');label.className='overview-filter-scope';label.dataset.filterScope=key;actions.appendChild(label);
        if(key!=='spread'){
          const control=document.createElement('label');control.className='chart-window-control';control.innerHTML='<span>Cửa sổ</span><select data-overview-window aria-label="Cửa sổ sổ lệnh"></select>';
          const source=document.querySelector('#overview-limit');if(source)control.querySelector('select').innerHTML=source.innerHTML;actions.appendChild(control);
        }else{
          const source=document.querySelector('#overview-limit');if(source){const control=document.createElement('label');control.className='chart-window-control';control.innerHTML='<span>Cửa sổ</span><select data-overview-window aria-label="Cửa sổ sổ lệnh"></select>';control.querySelector('select').innerHTML=source.innerHTML;actions.appendChild(control);}
        }
      }
      document.querySelectorAll('[data-overview-window]').forEach(select=>{select.value=document.querySelector('#overview-limit')?.value||'60';});
      updateOverviewFilterPresentation();
    }
    if(overview && !document.querySelector('#market-turnover-chart')) overview.insertAdjacentHTML('afterbegin',
      '<article class="panel panel-wide market-turnover-panel"><div class="panel-heading"><div><h2>Bối cảnh thị trường · OHLC ngày SSI</h2><p>Dữ liệu giá theo ngày, không phải thanh khoản sổ lệnh.</p></div><div class="chart-header-actions"><div class="turnover-metric-switch" role="group" aria-label="Chỉ số hiển thị"><button type="button" class="active" aria-pressed="true" data-turnover-metric="value">Giá trị khớp</button><button type="button" aria-pressed="false" data-turnover-metric="volume">Khối lượng</button></div></div></div><div id="market-turnover-kpis" class="turnover-kpis"></div><div class="turnover-legend"><span><i class="normal"></i>Phiên thường</span><span><i class="spike"></i>Phiên đột biến (>P95 của 20 phiên trước; cần đủ mẫu)</span><span><i class="average"></i>Trung bình 20 phiên</span></div><div id="market-turnover-chart" class="market-turnover-chart" role="img" aria-label="Biểu đồ giá trị giao dịch toàn thị trường theo phiên"></div><p id="market-turnover-note" class="analysis-note"></p></article>');
    const turnoverHeading=document.querySelector('#market-turnover-chart')?.closest('.panel')?.querySelector('.panel-heading');if(turnoverHeading&&!turnoverHeading.querySelector('[data-filter-scope="ohlc"]')){const scope=document.createElement('span');scope.className='overview-filter-scope';scope.dataset.filterScope='ohlc';const actions=turnoverHeading.querySelector('.chart-header-actions');if(actions)actions.appendChild(scope);else turnoverHeading.appendChild(scope);}
    if(overview && !document.querySelector('#historical-price-panel')) overview.insertAdjacentHTML('afterbegin',
      '<article id="historical-price-panel" class="panel overview-historical-stock-panel"><div class="panel-heading"><div><h2>Giá lịch sử SSI theo mã</h2><p>OHLC ngày đã lưu · chọn mã để xem các phiên giao dịch</p></div><span class="chip">SSI · DỮ LIỆU THẬT</span></div><div class="history-controls"><label>Tìm mã hoặc tên doanh nghiệp<input id="history-symbol-search" type="search" placeholder="Ví dụ: FPT hoặc ABB"></label><span id="history-progress" class="chip">Đang tải danh mục SSI…</span></div><div id="historical-price-summary" class="historical-price-summary"></div><div class="history-pagination"><button id="history-prev" class="button button-secondary" type="button">← Trang trước</button><span id="history-page-status"></span><button id="history-next" class="button button-secondary" type="button">Trang sau →</button></div><p id="historical-price-note" class="analysis-note">Giá đóng cửa là giá lịch sử SSI, không phải báo giá realtime hay dữ liệu sổ lệnh.</p></article><article id="live-trades-panel" class="panel panel-wide live-trades-panel"><div class="panel-heading"><div><h2>Khớp lệnh mới nhất từ SSI FastConnect</h2><p>Giá và khối lượng giao dịch đã khớp (TradeMessage), tách biệt với lượng đang chờ mua/bán trong sổ lệnh.</p></div><span id="live-trades-updated" class="chip">Đang chờ dữ liệu khớp lệnh…</span></div><div id="live-trade-tape"></div><p class="analysis-note">“KL khớp” là khối lượng của message giao dịch; “Tổng KL SSI báo” là trường total_volume của SSI. Dữ liệu cập nhật theo message, không phải OHLC lịch sử.</p></article>');
    const overviewKpis=document.querySelector('#view-overview .kpi-grid');if(overviewKpis&&!document.querySelector('#overview-data-context'))overviewKpis.insertAdjacentHTML('afterend','<div id="overview-data-context" class="data-context" role="status"></div>');
    if(overview && !document.querySelector('#imbalance-chart')) overview.insertAdjacentHTML('beforeend',
      '<article class="panel"><div class="panel-heading"><div><h2>Cân bằng khối lượng mua / bán (bid / ask)</h2><p>Mất cân bằng khối lượng chờ (queue imbalance) từ −1 đến +1</p></div></div><div id="imbalance-chart" class="chart-box chart-short"></div><p id="imbalance-reading" class="analysis-note"></p></article>'+
      '<article class="panel"><div class="panel-heading"><div><h2>Top 10 mã theo giá trị giao dịch</h2><p id="turnover-ranking-subtitle">OHLC SSI · sắp xếp theo giá trị khớp</p></div></div><div id="spread-compare" class="chart-box chart-short"></div><p id="turnover-chart-note" class="analysis-note"></p></article>'+
      '<article class="panel"><div class="panel-heading"><div><h2>5 mã tăng và 5 mã giảm mạnh</h2><p id="movers-ranking-subtitle">Trong nhóm mã dẫn đầu theo giá trị giao dịch OHLC SSI</p></div></div><div id="coverage-chart" class="chart-box chart-short"></div><p id="coverage-note" class="analysis-note"></p><p id="overview-analysis" class="analysis-note"></p></article>');
    if(overview && !document.querySelector('#liquidity-map')) overview.insertAdjacentHTML('beforeend',
      '<article class="panel panel-wide liquidity-map-panel"><div class="panel-heading"><div><h2>Bản đồ thanh khoản</h2><p>So sánh spread và độ sâu sổ lệnh theo mã cổ phiếu</p></div><span class="chip">SO SÁNH TƯƠNG ĐỐI</span></div><div class="liquidity-map-toolbar"><label>Tìm mã cổ phiếu<input id="liquidity-map-search" type="search" placeholder="Nhập mã, ví dụ FPT" autocomplete="off"></label><button type="button" class="button button-secondary" data-map-zoom>Phóng to</button><button type="button" class="button button-secondary" data-map-reset>Đặt lại</button><details class="liquidity-map-info"><summary aria-label="Thông tin biểu đồ" title="Cách đọc biểu đồ">ⓘ</summary><p>Spread thấp hơn thường thuận lợi hơn về chi phí theo báo giá; độ sâu cao hơn cho thấy giá trị niêm yết ba mức đầu lớn hơn. Vạch đứt là trung vị của nhóm đang chọn. Đây là so sánh tương đối, không phải dự báo hay điểm thanh khoản tổng hợp. Giá trong chú giải là giá khớp gần nhất SSI lưu được.</p></details></div><div id="liquidity-map-legend" class="liquidity-map-legend" aria-label="Lọc nhóm mã"></div><div class="liquidity-map-layout"><div id="liquidity-map" class="chart-box liquidity-map-canvas"></div><aside id="liquidity-map-highlights" class="liquidity-map-highlights"></aside></div><p id="liquidity-map-note" class="analysis-note liquidity-map-note"></p><div id="liquidity-map-modal" class="liquidity-map-modal" hidden><section class="liquidity-map-modal-card" role="dialog" aria-modal="true" aria-label="Bản đồ thanh khoản phóng to"><div class="liquidity-map-modal-heading"><h2>Bản đồ thanh khoản</h2><button type="button" class="button button-secondary" data-map-close>Đóng</button></div><div id="liquidity-map-expanded" class="chart-box liquidity-map-canvas"></div></section></div></article>');    if(overview&&!document.querySelector('#overview-market-data')){
      const details=document.createElement('details');details.id='overview-market-data';details.className='overview-market-data';
      details.innerHTML='<summary>Khớp lệnh SSI mới nhất</summary><div class="overview-market-data-content"></div>';
      const content=details.querySelector('.overview-market-data-content');
      const tradesPanel=document.querySelector('#live-trades-panel');
      if(tradesPanel){overview.after(details);content.appendChild(tradesPanel);}
      details.addEventListener('toggle',()=>{if(details.open)loadTradeTape();});
    }
    const detail=document.querySelector('#view-detail .kpi-grid');
    if(detail && !document.querySelector('#company-profile')) detail.insertAdjacentHTML('beforebegin','<article id="company-profile" class="company-profile"><div><span class="eyebrow">DOANH NGHIỆP ĐANG CHỌN</span><h2>—</h2><p></p></div><span class="company-sector"></span><button type="button" class="button button-secondary" data-quick-watch-current>＋ Thêm vào danh mục</button></article><article id="detail-analysis" class="analysis-panel"></article>');
    const detailGrid=document.querySelector('#view-detail .content-grid');
    if(detailGrid && !document.querySelector('#bookwalk-panel')) detailGrid.insertAdjacentHTML('beforeend','<article id="bookwalk-panel" class="panel detail-bookwalk-panel"><div class="panel-heading"><div><h2>Mô phỏng đi bộ sổ lệnh</h2><p>Ước lượng tĩnh trên cùng ảnh chụp dữ liệu (snapshot), không gửi lệnh</p></div></div><div class="bookwalk-layout"><div><div class="filter-bar bookwalk-controls"><label>Chiều<select id="bookwalk-side"><option value="buy">Mua theo giá bán (ask)</option><option value="sell">Bán theo giá mua (bid)</option></select></label><label>Khối lượng (cổ phiếu)<input id="bookwalk-quantity" type="number" min="100" step="100" value="10000"></label><label>Trượt giá tối đa (điểm cơ bản, bps)<input id="bookwalk-slippage" type="number" min="0" step="1" value="10"></label><button id="bookwalk-run" class="button button-primary" type="button">Mô phỏng</button></div><div id="bookwalk-result" class="analysis-note">Nhập khối lượng rồi chọn Mô phỏng. Tỷ lệ chỉ đo phần lượng được sổ lệnh ba mức giá đầu đáp ứng trong ảnh chụp dữ liệu (snapshot), không phải xác suất khớp lệnh thực tế.</div></div><aside class="bookwalk-formula"><h3>Cách tính trên sổ lệnh đang hiển thị</h3><p><b>Giá giữa</b> = (giá mua mức 1 + giá bán mức 1) ÷ 2</p><p><b>VWAP</b> = tổng (giá × lượng lấy ở từng mức) ÷ tổng lượng khớp</p><p><b>Trượt giá</b> = chênh VWAP với giá giữa ÷ giá giữa × 10.000 bps</p><p><b>Tỷ lệ khớp mô phỏng</b> = lượng đáp ứng ÷ lượng yêu cầu</p><small>Mua đi qua ask mức 1→3; bán đi qua bid mức 1→3. Phương pháp dùng sổ lệnh hiển thị để ước lượng tác động giá; xem <a href="https://arxiv.org/abs/1011.6402" target="_blank" rel="noreferrer">Cont, Kukanov &amp; Stoikov (2014)</a>. Đây là phép tính tĩnh, không bao gồm lệnh ẩn, hủy lệnh, ưu tiên hàng đợi hay phản ứng thị trường.</small></aside></div></article>');
    const bookwalkPanel=document.querySelector('#bookwalk-panel');
    const bookwalkControls=bookwalkPanel?.querySelector('.bookwalk-controls');bookwalkControls?.classList.remove('filter-bar');
    const formula=bookwalkPanel?.querySelector('aside.bookwalk-formula');
    if(formula){const disclosure=document.createElement('details'),heading=formula.querySelector('h3');disclosure.className='bookwalk-formula';disclosure.innerHTML=`<summary>${esc(heading?.textContent||'Cách tính')}</summary>${[...formula.children].filter(child=>child!==heading).map(child=>child.outerHTML).join('')}`;formula.replaceWith(disclosure);}
    const detailSpreadPanel=document.querySelector('#detail-spread-chart')?.closest('.panel');
    if(detailSpreadPanel&&!document.querySelector('#detail-history-range-controls')){detailSpreadPanel.querySelector('.panel-heading')?.insertAdjacentHTML('afterend','<div id="detail-history-range-controls" class="history-range-controls"><div class="history-range-presets" role="group" aria-label="Khoảng phiên áp dụng cho cả hai biểu đồ"><button type="button" data-detail-range="10s">10 phiên</button><button type="button" data-detail-range="20s">20 phiên</button><button type="button" data-detail-range="30s">30 phiên</button><button type="button" data-detail-range="all">Tất cả</button></div><label>Từ ngày<input id="detail-history-from" type="date"></label><label>Đến ngày<input id="detail-history-to" type="date"></label><button id="detail-history-apply" class="button button-secondary" type="button">Áp dụng</button><small>Khoảng phiên này lọc đồng thời biểu đồ spread và độ sâu theo bar SSI đã lưu.</small></div>');void loadOverviewDateBounds().then(()=>setDetailRange('30s'));}
    arrangeDetailWorkspace();
    const methodology=document.querySelector('#view-methodology .content-grid');
    if(methodology && !document.querySelector('#quality-summary')){const quality=document.createElement('article');quality.className='panel panel-wide methodology-quality';quality.innerHTML='<div class="panel-heading"><div><p class="eyebrow">KIỂM TRA DỮ LIỆU</p><h2>Chất lượng và lịch sử bộ thu thập dữ liệu (collector)</h2><p>Đếm ảnh chụp dữ liệu (snapshot) đã lưu và các lần chạy nhận dữ liệu.</p></div><span class="method-icon" aria-hidden="true">◉</span></div><div id="quality-summary" class="kpi-grid"></div><div id="collector-runs"></div>';const methodPanel=methodology.querySelector('#method-content')?.closest('.panel');if(methodPanel)methodPanel.before(quality);else methodology.appendChild(quality);}
    const methodHeading=document.querySelector('#view-methodology .page-heading');
    if(methodHeading&&!document.querySelector('#methodology-hero'))methodHeading.insertAdjacentHTML('afterend','<article id="methodology-hero" class="methodology-hero"><div class="methodology-hero-mark" aria-hidden="true">↗</div><div><p class="eyebrow">NGUỒN DỮ LIỆU</p><h2>Biết dữ liệu đến từ đâu trước khi đọc chỉ số</h2><p id="methodology-source">SSI FastConnect · kênh báo giá (quote) → máy chủ kiểm tra và lưu ảnh chụp dữ liệu (snapshot) → bảng tổng quan tính toán, biểu đồ và cảnh báo.</p><div class="method-pills"><span>Mô phỏng (DEMO) = dữ liệu tổng hợp</span><span>Trực tiếp (LIVE) = bộ thu thập đã nhận dữ liệu</span><span>Giao diện không tự mở kết nối WebSocket</span></div></div></article>');
    methodology?.classList.add('methodology-grid');
    arrangeOverviewCharts();
  }

  function arrangeOverviewCharts(){
    const view=document.querySelector('#view-overview'),context=document.querySelector('#overview-data-context');
    if(!view||view.querySelector('#overview-live-charts'))return;
    const live=document.createElement('section');live.id='overview-live-charts';live.className='overview-chart-section';
    live.innerHTML='<div class="overview-section-heading"><h2>Theo dõi thị trường trong phiên</h2><p>Thanh khoản thị trường và xếp hạng spread từ SSI; ngoài phiên hiển thị dữ liệu đã lưu gần nhất.</p></div><div class="overview-live-grid"></div>';
    const history=document.createElement('section');history.id='overview-saved-charts';history.className='overview-chart-section';
    history.innerHTML='<div class="overview-section-heading"><h2>Theo dõi phiên lịch sử gần nhất</h2><p>Các biểu đồ và bảng dùng dữ liệu SSI đã lưu; chọn mục để xem tại đây.</p></div><div class="overview-chart-tabs" role="tablist" aria-label="Chọn dữ liệu phiên đã lưu"><button type="button" role="tab" id="overview-tab-depth" aria-controls="overview-panel-depth" aria-selected="false" tabindex="-1" data-overview-saved-tab="depth">Độ sâu sổ lệnh</button><button type="button" role="tab" id="overview-tab-spread" aria-controls="overview-panel-spread" aria-selected="true" tabindex="0" data-overview-saved-tab="spread">Spread</button><button type="button" role="tab" id="overview-tab-breadth" aria-controls="overview-panel-breadth" aria-selected="false" tabindex="-1" data-overview-saved-tab="breadth">Độ rộng tăng – giảm</button><button type="button" role="tab" id="overview-tab-turnover" aria-controls="overview-panel-turnover" aria-selected="false" tabindex="-1" data-overview-saved-tab="turnover">Bối cảnh OHLC</button><button type="button" role="tab" id="overview-tab-market-history" aria-controls="overview-panel-market-history" aria-selected="false" tabindex="-1" data-overview-saved-tab="market-history">Giá & mã nổi bật</button><button type="button" role="tab" id="overview-tab-map" aria-controls="overview-panel-map" aria-selected="false" tabindex="-1" data-overview-saved-tab="map">Bản đồ thanh khoản</button></div><div class="overview-saved-grid"></div>';
    const liveGrid=live.querySelector('.overview-live-grid'),savedGrid=history.querySelector('.overview-saved-grid');
    const panelFor=selector=>document.querySelector(selector)?.closest('.panel');
    const livePanels=[panelFor('#overview-ranking'),panelFor('#market-liquidity-chart')];
    const savedPanels=[panelFor('#spread-chart'),panelFor('#depth-chart'),panelFor('#imbalance-chart'),panelFor('#market-turnover-chart'),panelFor('#liquidity-map')];
    const anchor=context||view.querySelector('.kpi-grid.overview-liquidity-kpis');
    if(anchor)anchor.insertAdjacentElement('afterend',live);else view.prepend(live);
    live.insertAdjacentElement('afterend',history);
    livePanels.forEach(panel=>{if(!panel)return;panel.classList.add('overview-live-card');liveGrid.appendChild(panel);});
    const savedKeys=['spread','depth','breadth','turnover','map'];
    savedPanels.forEach((panel,index)=>{if(!panel)return;const key=savedKeys[index],panelId=`overview-panel-${key}`;panel.classList.add('overview-tab-panel','overview-saved-card');panel.id=panelId;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',`overview-tab-${key}`);panel.dataset.overviewChartPanel=key;panel.hidden=key!=='spread';savedGrid.appendChild(panel);});
    const marketHistoryPanel=document.createElement('article');marketHistoryPanel.id='overview-panel-market-history';marketHistoryPanel.className='panel overview-tab-panel overview-saved-card overview-history-data-tab';marketHistoryPanel.setAttribute('role','tabpanel');marketHistoryPanel.setAttribute('aria-labelledby','overview-tab-market-history');marketHistoryPanel.dataset.overviewChartPanel='market-history';marketHistoryPanel.hidden=true;
    const historyPricePanel=panelFor('#historical-price-panel'),leaderPanels=[panelFor('#spread-compare'),panelFor('#coverage-chart')].filter(Boolean);
    if(historyPricePanel){marketHistoryPanel.appendChild(historyPricePanel);savedGrid.appendChild(marketHistoryPanel);}
    leaderPanels.forEach(panel=>marketHistoryPanel.appendChild(panel));
    const footnote=view.querySelector(':scope > .footnote');if(footnote)history.appendChild(footnote);
    const oldGrid=view.querySelector(':scope > .content-grid');if(oldGrid&&!oldGrid.querySelector('.panel'))oldGrid.remove();
  }

  function arrangeDetailWorkspace(){
    const view=document.querySelector('#view-detail'),grid=view?.querySelector('.content-grid');
    if(!view||!grid||view.querySelector('#detail-workspace'))return;
    const analysis=view.querySelector('#detail-analysis');
    if(analysis&&!analysis.closest('.detail-analysis-disclosure')){
      const disclosure=document.createElement('details');disclosure.className='detail-analysis-disclosure';
      const summary=document.createElement('summary');summary.textContent='Phân tích nhanh và giới hạn';
      analysis.before(disclosure);disclosure.append(summary,analysis);
    }
    const workspace=document.createElement('div');workspace.id='detail-workspace';workspace.className='detail-workspace';
    workspace.innerHTML='<div class="detail-workspace-tabs" role="tablist" aria-label="Các nhóm thông tin cổ phiếu"><button type="button" role="tab" id="detail-tab-summary" aria-controls="detail-pane-summary" aria-selected="true" tabindex="0" data-detail-tab="summary">Tổng quan</button><button type="button" role="tab" id="detail-tab-charts" aria-controls="detail-pane-charts" aria-selected="false" tabindex="-1" data-detail-tab="charts">Biểu đồ thanh khoản</button><button type="button" role="tab" id="detail-tab-book" aria-controls="detail-pane-book" aria-selected="false" tabindex="-1" data-detail-tab="book">Sổ lệnh & mô phỏng</button><button type="button" role="tab" id="detail-tab-history" aria-controls="detail-pane-history" aria-selected="false" tabindex="-1" data-detail-tab="history">Lịch sử & cảnh báo</button></div><div class="detail-workspace-panes"><section class="detail-workspace-pane detail-summary-pane" id="detail-pane-summary" role="tabpanel" aria-labelledby="detail-tab-summary" data-detail-pane="summary"></section><section class="detail-workspace-pane" id="detail-pane-charts" role="tabpanel" aria-labelledby="detail-tab-charts" data-detail-pane="charts" hidden></section><section class="detail-workspace-pane" id="detail-pane-book" role="tabpanel" aria-labelledby="detail-tab-book" data-detail-pane="book" hidden></section><section class="detail-workspace-pane" id="detail-pane-history" role="tabpanel" aria-labelledby="detail-tab-history" data-detail-pane="history" hidden></section></div>';
    const destinations={
      summary:['#company-profile','.detail-analysis-disclosure','.kpi-grid'],
      charts:['#detail-spread-chart','#detail-depth-chart'],
      book:['#orderbook','#bookwalk-panel'],
      history:['#detail-alerts','.detail-history']
    };
    // Resolve and retain the existing content before replacing its parent grid.
    // Querying after grid.replaceWith() would lose access to every child panel.
    const destinationNodes=Object.fromEntries(Object.entries(destinations).map(([key,selectors])=>[
      key,selectors.map(selector=>view.querySelector(selector)?.closest('.panel,details.panel')||view.querySelector(selector)).filter(Boolean)
    ]));
    grid.replaceWith(workspace);
    for(const [key,selectors] of Object.entries(destinations)){
      const pane=workspace.querySelector(`[data-detail-pane="${key}"]`);
      destinationNodes[key].forEach(node=>pane.appendChild(node));
    }
    const sharedRange=view.querySelector('#detail-history-range-controls');
    if(sharedRange)workspace.querySelector('#detail-pane-charts')?.prepend(sharedRange);
    workspace.addEventListener('click',event=>{const tab=event.target.closest('[data-detail-tab]');if(tab)setDetailWorkspaceTab(tab.dataset.detailTab,true);});
    workspace.addEventListener('keydown',event=>{
      const current=event.target.closest('[data-detail-tab]');if(!current)return;
      const tabs=[...workspace.querySelectorAll('[data-detail-tab]')],index=tabs.indexOf(current);
      const next=event.key==='ArrowRight'?tabs[(index+1)%tabs.length]:event.key==='ArrowLeft'?tabs[(index-1+tabs.length)%tabs.length]:event.key==='Home'?tabs[0]:event.key==='End'?tabs[tabs.length-1]:null;
      if(next){event.preventDefault();setDetailWorkspaceTab(next.dataset.detailTab,true);next.focus();}
    });
    const requestedTab=new URLSearchParams(location.search).get('detailTab');
    setDetailWorkspaceTab(requestedTab==='overview'?'charts':requestedTab||'summary',false);
  }

  function setDetailWorkspaceTab(value,updateUrl=true){
    const allowed=['summary','charts','book','history'],active=allowed.includes(value)?value:'summary';
    document.querySelectorAll('#detail-workspace [data-detail-tab]').forEach(tab=>{const selected=tab.dataset.detailTab===active;tab.setAttribute('aria-selected',String(selected));tab.tabIndex=selected?0:-1;});
    document.querySelectorAll('#detail-workspace [data-detail-pane]').forEach(pane=>{pane.hidden=pane.dataset.detailPane!==active;});
    if(updateUrl){const url=new URL(location.href);url.searchParams.set('detailTab',active);history.replaceState(null,'',url);}
  }

  function bindOverviewChartTabs(){
    const activate=tab=>{
      const key=tab?.dataset.overviewSavedTab;if(!key)return;
      document.querySelectorAll('[data-overview-saved-tab]').forEach(button=>{const active=button===tab;button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;});
      document.querySelectorAll('#overview-saved-charts [data-overview-chart-panel]').forEach(panel=>{panel.hidden=panel.dataset.overviewChartPanel!==key;});
      const status=overviewDataStore.status||state.status||window.MarketClock?.get?.()||{};
      const windowMinutes=Number(document.querySelector('#overview-limit')?.value||overviewDataStore.filters.chartWindow||60);
      if(key==='depth')void loadOverviewDepth(windowMinutes);
      if(key==='map')void loadResearchPanels(null,windowMinutes,status,{map:true});
      if(key==='breadth')void loadSavedMarketBreadthChart(status);
      if(key==='turnover')void loadMarketTurnover();
      if(key==='market-history'){void historicalPriceChart(document.querySelector('#overview-symbol')?.value||'__all__',500);void loadSavedOhlcLeaders(status);}
    };
    document.addEventListener('click',event=>{const tab=event.target?.closest?.('[data-overview-saved-tab]');if(tab)activate(tab);});
    document.addEventListener('keydown',event=>{
      const current=event.target?.closest?.('[data-overview-saved-tab]');if(!current)return;
      const tabs=[...document.querySelectorAll('[data-overview-saved-tab]')],index=tabs.indexOf(current);let next=index;
      if(event.key==='ArrowRight')next=(index+1)%tabs.length;else if(event.key==='ArrowLeft')next=(index-1+tabs.length)%tabs.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=tabs.length-1;else return;
      event.preventDefault();tabs[next]?.focus();activate(tabs[next]);
    });
  }

  function formatVnDate(raw){return window.formatVnDate?window.formatVnDate(raw):String(raw||'—');}
  function formatVnTime(raw,seconds=false){const d=new Date(raw);return Number.isNaN(d.valueOf())?String(raw||'—').slice(11,16):d.toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour:'2-digit',minute:'2-digit',...(seconds?{second:'2-digit'}:{})});}
  function axisTime(row){const raw=row?.trading_date||row?.minute||row?.source_ts_vn||row?.received_at_vn||row?.source_timestamp||row?.received_at_utc||row?.timestamp;if(!raw)return '—';if(row?.trading_date)return formatVnDate(raw);return `${formatVnDate(String(raw).slice(0,10))} ${formatVnTime(raw,true)}`;}
  function axisTickTime(row,index=0){const raw=row?.trading_date||row?.minute||row?.source_ts_vn||row?.received_at_vn||row?.source_timestamp||row?.received_at_utc||row?.timestamp;if(!raw)return '—';if(row?.trading_date)return formatVnDate(raw);const time=formatVnTime(raw),date=formatVnDate(String(raw).slice(0,10));return index===2?`${time} · ${date}`:index===0?`${date} ${time}`:time;}
  function niceTicks(min,max,count=4){
    if(!Number.isFinite(min)||!Number.isFinite(max))return [];
    if(min===max){const pad=Math.abs(max)*.05||1;min-=pad;max+=pad;}
    const raw=(max-min)/count,power=Math.pow(10,Math.floor(Math.log10(raw))),fraction=raw/power;
    const unit=fraction<=1?1:fraction<=2?2:fraction<=5?5:10,step=unit*power;
    const low=Math.floor(min/step)*step,high=Math.ceil(max/step)*step,ticks=[];
    for(let value=low;value<=high+step*.0001;value+=step)ticks.push(Number(value.toPrecision(12)));
    return ticks;
  }
  function axisNumber(value,key){
    if(key.includes('imbalance'))return num(value,2);
    if(key.includes('depth')&&Math.abs(value)>=1e9)return `${num(value/1e9,1)} tỷ`;
    if(key.includes('depth')&&Math.abs(value)>=1e6)return `${num(value/1e6,1)} triệu`;
    if(key==='count'&&Math.abs(value)>=1e6)return num(value/1e6,1)+' tr';
    return num(value,key.includes('spread')?1:0);
  }
  function aggregateByMinute(rows,key){
    const minutes=new Map();
    for(const row of rows){
      const raw=row.received_at_vn||row.source_ts_vn||row.received_at_utc;
      const minute=raw?String(raw).slice(0,16):null,value=Number(row[key]);
      if(!minute||!Number.isFinite(value))continue;
      if(!minutes.has(minute))minutes.set(minute,new Map());
      const bySymbol=minutes.get(minute),ticker=row.symbol||'UNKNOWN';
      if(!bySymbol.has(ticker))bySymbol.set(ticker,[]);
      bySymbol.get(ticker).push(value);
    }
    const median=values=>{const sorted=values.slice().sort((a,b)=>a-b),m=sorted.length>>1;return sorted.length%2?sorted[m]:(sorted[m-1]+sorted[m])/2;};
    return [...minutes.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([minute,bySymbol])=>{
      const perTicker=[...bySymbol.values()].map(median);
      return {minute:minute+':00',[key]:median(perTicker),sample_count:perTicker.length};
    });
  }
  function setChartNote(id,text){
    const node=document.querySelector('#'+id);if(!node)return;
    const noteId=id+'-definition';let note=document.getElementById(noteId);
    if(!note){note=document.createElement('p');note.id=noteId;note.className='analysis-note chart-definition';node.insertAdjacentElement('afterend',note);}
    note.textContent=text;
  }
  function renderTradeTape(data){
    const node=document.querySelector('#live-trade-tape'),stamp=document.querySelector('#live-trades-updated');
    if(!node)return;
    if(data?.error){if(stamp)stamp.textContent='Không tải được giao dịch đã lưu';node.innerHTML='<div class="empty-state research-retry"><span>Chưa đọc được TradeMessage đã lưu từ database. Lỗi tải dữ liệu không đồng nghĩa SSI không gửi giao dịch.</span><button type="button" class="button button-secondary" data-retry-trades>Thử tải lại</button></div>';return;}
    const trades=data?.trades||[];
    if(stamp)stamp.textContent=trades.length?`${num(trades.length,0)} giao dịch SSI đã lưu · mới nhất ${window.fmtTime(trades[0].received_at_vn)}`:'Database chưa có TradeMessage SSI đã lưu';
    node.innerHTML=window.table(['Mã','Giá khớp (đồng/cổ phiếu)','KL khớp (cổ phiếu)','Tổng KL SSI báo','Bên (SSI)','Thời điểm nguồn'],trades.map(t=>[
      `<b>${esc(t.symbol)}</b>`,num(t.price,0),num(t.quantity,0),num(t.total_volume,0),esc(t.side||'—'),window.fmtTime(t.source_ts_vn||t.received_at_vn)
    ]),`Chưa có TradeMessage đã lưu${data?.symbol?` cho ${esc(data.symbol)}`:''} trong phạm vi này. Bảng này không thay bằng OHLC lịch sử.`);
  }
  async function loadTradeTape(force=false){
    const node=document.querySelector('#live-trade-tape');if(!node)return;
    const selected=document.querySelector('#overview-symbol')?.value||'__all__',key=selected.toUpperCase(),cached=tradeTapeCache.get(key);
    if(tradeTapeRequests.has(key))return tradeTapeRequests.get(key);
    if(!force&&cached&&Date.now()-cached.at<5000){renderTradeTape(cached.data);return;}
    const request=(async()=>{
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),20000);
      try{const query=`/api/trades?limit=25${selected!=='__all__'?'&symbol='+encodeURIComponent(selected):''}`,response=await fetch(query,{cache:'no-store',signal:controller.signal});if(!response.ok)throw new Error(`HTTP ${response.status}`);const data=await response.json();tradeTapeCache.set(key,{data,at:Date.now()});if((document.querySelector('#overview-symbol')?.value||'__all__').toUpperCase()===key)renderTradeTape(data);}
      catch(_){const saved=tradeTapeCache.get(key);if(saved){if((document.querySelector('#overview-symbol')?.value||'__all__').toUpperCase()===key){renderTradeTape(saved.data);const stamp=document.querySelector('#live-trades-updated');if(stamp)stamp.textContent=`Làm mới thất bại · đang giữ ${num(saved.data.trades?.length||0,0)} giao dịch đã lưu`;}}else if((document.querySelector('#overview-symbol')?.value||'__all__').toUpperCase()===key)renderTradeTape({error:true});}
      finally{clearTimeout(timeout);tradeTapeRequests.delete(key);}
    })();
    tradeTapeRequests.set(key,request);return request;
  }
  function sampleChartRows(rows, limit, valueOf) {
    if (rows.length <= limit) return rows;
    const bucketCount=Math.max(1,Math.floor((limit-2)/2)),bucketSize=(rows.length-2)/bucketCount,selected=new Set([0,rows.length-1]);
    for(let bucket=0;bucket<bucketCount;bucket++){
      const start=1+Math.floor(bucket*bucketSize),end=Math.min(rows.length-1,1+Math.floor((bucket+1)*bucketSize));let minIndex=-1,maxIndex=-1,minValue=Infinity,maxValue=-Infinity;
      for(let index=start;index<end;index++){const value=Number(valueOf(rows[index]));if(!Number.isFinite(value))continue;if(value<minValue){minValue=value;minIndex=index;}if(value>maxValue){maxValue=value;maxIndex=index;}}
      if(minIndex>=0)selected.add(minIndex);if(maxIndex>=0)selected.add(maxIndex);
    }
    return [...selected].sort((a,b)=>a-b).slice(0,limit).map(index=>rows[index]);
  }
  function lineChart(node, series, key, label) {
    if(!node)return;
    const pointLimit=Math.max(2,Math.floor(500/Math.max(1,series.length)));
    const entries=series.map(s=>({name:s.name,rows:sampleChartRows((s.rows||[]).filter(r=>r[key]!=null&&Number.isFinite(Number(r[key]))),pointLimit,r=>r[key]),color:s.color})).filter(s=>s.rows.length>0);
    if(!entries.length){node.innerHTML='<div class="empty-state"><b>Chưa có snapshot quote SSI để vẽ chỉ số sổ lệnh.</b><br>Biểu đồ này cần giá và khối lượng bid/ask. OHLC lịch sử được hiển thị ở các biểu đồ giao dịch bên dưới, không dùng để thay thế.</div>';return;}
    const W=900,H=286,L=92,R=18,T=24,B=60,vals=entries.flatMap(e=>e.rows.map(r=>Number(r[key]))),lo=Math.min(...vals),hi=Math.max(...vals),ticks=niceTicks(lo,hi,4),axisLo=ticks[0],axisHi=ticks[ticks.length-1],span=axisHi-axisLo||1;
    let svg=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">`,hover=[];
    ticks.forEach(v=>{const y=T+(axisHi-v)/span*(H-T-B);svg+=`<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" stroke="#e2ebe4"/><text x="${L-10}" y="${y+4}" text-anchor="end" fill="#526b5d" font-size="11">${axisNumber(v,key)}</text>`;});
    const unit=key.includes('spread')?'điểm cơ bản (bps)':key.includes('depth')?'đồng × cổ phiếu':key==='close_price'?'đồng/cổ phiếu':key==='count'?'mã cổ phiếu':key==='value'?'cổ phiếu':key.includes('imbalance')?'tỷ lệ':'';
    entries.forEach((e,seriesIndex)=>{const points=e.rows.map((r,i)=>({r,v:Number(r[key]),x:L+i/(e.rows.length-1)*(W-L-R)}));points.forEach(p=>p.y=T+(axisHi-p.v)/span*(H-T-B));const path=points.map((p,i)=>`${i?'L':'M'}${p.x},${p.y}`).join(' ');svg+=`<g class="chart-series" data-series-index="${seriesIndex}"><path d="${path}" fill="none" stroke="${e.color}" stroke-width="2.7" stroke-linecap="round"/>`;for(const p of points){const sample=p.r.sample_count?` · ${num(p.r.sample_count,0)} mã`:'';const tip=`${e.name} · ${axisTime(p.r)} · ${label}: ${num(p.v,key.includes('imbalance')?3:0)} ${unit}${sample}`;hover.push({x:p.x,y:p.y,text:tip,seriesIndex,visible:true});svg+=`<circle class="chart-hover-point" cx="${p.x}" cy="${p.y}" r="8" fill="transparent" tabindex="0"><title>${esc(tip)}</title></circle>`;}svg+='</g>';});
    const base=entries[0].rows,tickCount=Math.min(5,base.length),multiSession=new Set(base.map(row=>String(row.minute||'').slice(0,10))).size>1;for(let tick=0;tick<tickCount;tick++){const idx=base.length===1?0:Math.round(tick*(base.length-1)/(tickCount-1)),x=L+(base.length===1?.5:idx/(base.length-1))*(W-L-R),anchor=tick===0?'start':tick===tickCount-1?'end':'middle',raw=base[idx]?.minute||base[idx]?.trading_date,labelText=multiSession?formatVnDate(String(raw).slice(0,10)):base[idx]?.minute&&tick===tickCount-1?`${formatVnTime(raw)} · ${formatVnDate(String(raw).slice(0,10))}`:axisTickTime(base[idx],tick===0?0:1);svg+=`<line x1="${x}" y1="${H-B}" x2="${x}" y2="${H-B+4}" stroke="#9caf9f"/><text x="${x}" y="${H-B+17}" text-anchor="${anchor}" fill="#40594a" font-size="10">${esc(labelText)}</text>`;}
    const firstStamp=base[0]?.minute||base[0]?.trading_date,sessionDate=firstStamp?formatVnDate(String(firstStamp).slice(0,10)):'';const timeContext=multiSession?'Thời gian · các phiên giao dịch · giờ Việt Nam':base[0]?.minute?`Thời gian · phiên ${sessionDate} · giờ Việt Nam`:'Thời gian · giờ Việt Nam';
    svg+=`<text x="${L}" y="12" fill="#40594a" font-size="10">${esc(label)} · đơn vị: ${unit||'giá trị'}</text><text x="${L+(W-L-R)/2}" y="${H-5}" text-anchor="middle" fill="#40594a" font-size="10">${esc(timeContext)}</text></svg><div class="chart-legend">${entries.map((e,i)=>`<button type="button" data-series-index="${i}" aria-pressed="true" aria-label="Bật hoặc tắt ${esc(e.name)}"><i style="background:${e.color}"></i>${esc(e.name)}</button>`).join('')}</div>`;node.innerHTML=svg;if(window.attachChartTooltip)window.attachChartTooltip(node,node.querySelector('svg'),hover,W,H);node.querySelectorAll('.chart-legend button').forEach(button=>button.addEventListener('click',()=>{const index=Number(button.dataset.seriesIndex),visible=button.getAttribute('aria-pressed')==='true';button.setAttribute('aria-pressed',String(!visible));const group=node.querySelector(`.chart-series[data-series-index="${index}"]`);if(group)group.style.display=visible?'none':'';hover.forEach(point=>{if(point.seriesIndex===index)point.visible=!visible;});}));
  }
  function advanceDeclineChart(node,rows){
    if(!node)return;
    const data=sampleChartRows((rows||[]).map(r=>({...r,net:Number(r.advancing||0)-Number(r.declining||0)})).filter(r=>Number.isFinite(r.net)),500,r=>r.net);
    if(!data.length){node.innerHTML='<div class="empty-state">Chưa có dữ liệu OHLC SSI để so sánh số mã tăng và giảm.</div>';return;}
    const W=900,H=286,L=76,R=18,T=25,B=60,peak=Math.max(1,...data.map(r=>Math.abs(r.net))),ticks=niceTicks(-peak,peak,4),lo=Math.min(0,ticks[0]??-peak),hi=Math.max(0,ticks.at(-1)??peak),span=hi-lo||1,plotW=W-L-R,plotH=H-T-B,zeroY=T+(hi/span)*plotH,slot=plotW/data.length,barW=Math.max(2,Math.min(14,slot*.62)),hover=[];
    let svg=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Biểu đồ cột chênh lệch số mã tăng trừ số mã giảm theo phiên">`;
    for(const value of ticks){const y=T+(hi-value)/span*plotH,zero=value===0;svg+=`<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" stroke="${zero?'#496453':'#e2ebe4'}" stroke-width="${zero?2:1}"/><text x="${L-10}" y="${y+4}" text-anchor="end" fill="#526b5d" font-size="11">${num(value,0)}</text>`;}
    data.forEach((r,i)=>{const cx=L+(i+.5)*slot,y=T+(hi-r.net)/span*plotH,top=Math.min(zeroY,y),height=Math.max(1,Math.abs(zeroY-y)),color=r.net<0?'#d93632':'#008a45',date=formatVnDate(r.trading_date),label=r.net>0?`+${num(r.net,0)}`:num(r.net,0),tip=`${r.trading_date?formatVnDate(r.trading_date):'Phiên'} · Chênh lệch tăng − giảm: ${label} mã · ${num(r.advancing,0)} mã tăng, ${num(r.declining,0)} mã giảm`;svg+=`<rect x="${cx-barW/2}" y="${top}" width="${barW}" height="${height}" rx="2" fill="${color}" opacity=".9"><title>${esc(tip)}</title></rect><circle class="chart-hover-point" cx="${cx}" cy="${y}" r="9" fill="transparent" tabindex="0"><title>${esc(tip)}</title></circle>`;hover.push({x:cx,y,text:tip,seriesIndex:0,visible:true});});
    const labels=Array.from(new Set([0,Math.round((data.length-1)/4),Math.round((data.length-1)/2),Math.round((data.length-1)*3/4),data.length-1]));labels.forEach((idx,j)=>{const x=L+(idx+.5)*slot,anchor=j===0?'start':j===labels.length-1?'end':'middle',date=formatVnDate(data[idx].trading_date);svg+=`<line x1="${x}" y1="${H-B}" x2="${x}" y2="${H-B+4}" stroke="#9caf9f"/><text x="${x}" y="${H-B+17}" text-anchor="${anchor}" fill="#40594a" font-size="10">${esc(date)}</text>`;});
    svg+=`<text x="${L}" y="12" fill="#40594a" font-size="10">Số mã tăng trừ số mã giảm · đơn vị: mã cổ phiếu</text><text x="${L+plotW/2}" y="${H-5}" text-anchor="middle" fill="#40594a" font-size="10">Thời gian · giờ Việt Nam</text></svg><div class="chart-legend chart-legend-static"><span><i style="background:#008a45"></i>Mã tăng nhiều hơn</span><span><i style="background:#d93632"></i>Mã giảm nhiều hơn</span></div>`;
    node.innerHTML=svg;if(window.attachChartTooltip)window.attachChartTooltip(node,node.querySelector('svg'),hover,W,H);
  }
  function bars(node, items, labelKey, valueKey, color='#008A45', format=(v)=>num(v)) {
    if(!node)return;if(!items.length){node.innerHTML='<div class="empty-state">Chưa có dữ liệu.</div>';return;}
    const values=items.map(x=>Number(x[valueKey])||0),signed=valueKey==='change_pct',minValue=signed?Math.min(...values,0):0,maxValue=Math.max(...values,1),ticks=niceTicks(minValue,maxValue,4),axisMin=ticks[0]??minValue,axisMax=ticks[ticks.length-1]??maxValue,range=axisMax-axisMin||1,zeroPct=(0-axisMin)/range*100,unit=valueKey.includes('spread')?'điểm cơ bản (bps)':valueKey==='count'?'mã':valueKey==='turnover_bil'?'tỷ đồng':valueKey==='change_pct'?'% thay đổi':'giá trị';
    const tickText=value=>`${num(value,value<10?1:0)}${signed?'%':''}`;
    const rows=items.map(item=>{const value=Number(item[valueKey])||0,width=Math.max(1,Math.abs(value)/range*100),left=signed?(value<0?zeroPct-width:zeroPct):0,barColor=signed?(value<0?'#D84A42':'#008A45'):color,trackStyle=signed?`background:linear-gradient(90deg,#eef3f1 0%,#eef3f1 ${zeroPct}%,#98aaa0 ${zeroPct}%,#98aaa0 calc(${zeroPct}% + 1px),#eef3f1 calc(${zeroPct}% + 1px),#eef3f1 100%)`:'';return `<div class="bar-row${signed&&value<0?' down':''}" title="${esc(item[labelKey])}: ${esc(format(value))}"><span>${esc(item[labelKey])}</span><div class="bar-track" style="${trackStyle}"><i style="left:${left}%;width:${width}%;background:${barColor}"></i></div><b>${format(value)}</b></div>`;}).join('');
    node.innerHTML=`<div class="bar-axis"><span>Mã cổ phiếu</span><div>${ticks.map(value=>`<b>${tickText(value)}</b>`).join('')}</div><span>${unit}</span></div><div class="bar-chart">${rows}</div><div class="bar-axis-caption">${unit} · cột bắt đầu từ 0${signed?' ở vạch giữa; xanh là tăng, đỏ là giảm':''}; nhãn cuối mỗi hàng là giá trị nguồn</div>`;
  }
  const liquidityMapState={data:null,selected:'',hidden:new Set(),hovering:false,observer:null,tooltip:null,points:[],touchTap:null};
  const mapSymbol=value=>String(value||'').trim().toUpperCase();
  function liquidityMapGroup(point){if(point.quadrant==='spread_narrow_depth_thick')return'good';if(point.quadrant==='spread_wide_depth_thin')return'bad';return'mixed';}
  function ensureLiquidityMapTooltip(){if(!liquidityMapState.tooltip){const el=document.createElement('div');el.className='liquidity-map-tooltip';el.setAttribute('role','status');el.setAttribute('aria-live','polite');document.body.appendChild(el);liquidityMapState.tooltip=el;}return liquidityMapState.tooltip;}
  function showLiquidityMapTooltip(point,event){const tip=ensureLiquidityMapTooltip(),price=point.price==null?'Chưa có giá SSI':`${num(point.price,2)} đ`,priceLabel=point.price_source==='trade'?'Giá khớp gần nhất SSI':'Giá quote SSI',priceTime=point.price_as_of?` · ${esc(point.price_as_of)}`:'',tick=point.tick_size==null?'—':`${num(point.tick_size,4)} đ`,ticks=point.median_spread_ticks==null?'—':num(point.median_spread_ticks,2),depth=point.median_total_depth_value==null?'—':`${num(point.median_total_depth_value,0)} đ × cổ phiếu`;tip.innerHTML=`<strong>${esc(point.symbol)}${point.name?` · ${esc(point.name)}`:''}</strong><div>Sàn: ${esc(point.exchange||'Chưa có thông tin')}</div><div>${priceLabel}: ${price}${priceTime}</div><div>Bước giá: ${tick}</div><div>Spread trung vị: ${num(point.median_spread_bps,2)} bps · ${ticks} bước giá</div><div>Độ sâu top 3: ${depth}</div><div>Số bar: ${num(point.n_bars??point.sample_count,0)}</div>`;tip.classList.add('visible');const pad=14,rect=tip.getBoundingClientRect();tip.style.left=`${Math.max(8,Math.min(event.clientX+pad,innerWidth-rect.width-8))}px`;tip.style.top=`${Math.max(8,Math.min(event.clientY+pad,innerHeight-rect.height-8))}px`;}  function hideLiquidityMapTooltip(){liquidityMapState.tooltip?.classList.remove('visible');}
  function nearestLiquidityPoint(event,root){const svg=root.querySelector('svg');if(!svg)return null;const rect=svg.getBoundingClientRect(),width=Number(svg.getAttribute('width'))||rect.width,height=Number(svg.getAttribute('height'))||rect.height,x=(event.clientX-rect.left)*width/rect.width,y=(event.clientY-rect.top)*height/rect.height;let best=null,distance=Infinity;for(const item of liquidityMapState.points){if(item.root!==root)continue;const d=Math.hypot(item.x-x,item.y-y);if(d<distance){distance=d;best=item;}}return best&&distance<=22?best:null;}
  function openLiquiditySymbol(symbol){const ticker=mapSymbol(symbol),detail=document.querySelector('#detail-symbol');if(!detail||!ticker||!/^[A-Z0-9]{2,6}$/.test(ticker)||typeof window.setRoute!=='function')return false;setDetailSelectValue(ticker);localStorage.setItem('sli-detail-symbol',ticker);const input=document.querySelector('#detail-symbol-search');if(input)input.value=ticker;detailSearchDirty=false;const url=new URL(location.href);url.searchParams.set('symbol',ticker);history.replaceState(null,'',url);window.setRoute('detail');return true;}
  // Capture the click before ranking widgets can stop propagation. This covers
  // both the overview preview and the full rankings table (including rows that
  // are replaced during filtering/pagination).
  document.addEventListener('click',event=>{const button=event.target?.closest?.('#view-rankings .rank-symbol, #overview-ranking .rank-symbol');if(!button)return;event.preventDefault();event.stopImmediatePropagation();openLiquiditySymbol(button.dataset.symbol||button.textContent);},true);
  function renderLiquidityHighlights(points){const node=document.querySelector('#liquidity-map-highlights');if(!node)return;const groups=[['good','Nhóm thuận lợi'],['bad','Nhóm cần lưu ý'],['mixed','Nhóm hỗn hợp']];node.innerHTML=groups.map(([key,title])=>{let rows=points.filter(p=>liquidityMapGroup(p)===key);if(key==='good')rows.sort((a,b)=>Number(a.median_spread_bps)-Number(b.median_spread_bps)||Number(b.median_total_depth_value)-Number(a.median_total_depth_value));else if(key==='bad')rows.sort((a,b)=>Number(b.median_spread_bps)-Number(a.median_spread_bps));else rows.sort((a,b)=>Number(b.n_bars??b.sample_count)-Number(a.n_bars??a.sample_count));rows=rows.slice(0,5);return `<section class="liquidity-map-group-list"><h3>${title}</h3>${rows.length?rows.map(p=>`<button type="button" data-map-select="${esc(p.symbol)}" class="liquidity-map-row${liquidityMapState.selected===p.symbol?' selected':''}"><strong>${esc(p.symbol)}</strong><span>${num(p.median_spread_bps,1)} bps · ${num(p.median_total_depth_value/1e6,1)} tr</span></button>`).join(''):'<p>Chưa có mã đủ điều kiện.</p>'}</section>`;}).join('');}
  function mapNiceTicks(min,max){const values=[];const lo=Math.floor(Math.log10(Math.max(min,1e-6)))-1,hi=Math.ceil(Math.log10(Math.max(max,1e-6)))+1;for(let e=lo;e<=hi;e++)for(const m of [1,2,5])values.push(m*10**e);return [...new Set(values)].sort((a,b)=>a-b);}
  function makeLiquidityMapSvg(root,data){const allPoints=(data.points||[]).filter(p=>Number.isFinite(Number(p.median_spread_bps))&&Number(p.median_total_depth_value)>0),points=allPoints.length<=500?allPoints:Array.from({length:500},(_,i)=>allPoints[Math.round(i*(allPoints.length-1)/499)]);const width=Math.max(320,Math.floor(root.clientWidth)),height=Math.max(360,Math.floor(root.clientHeight));if(!points.length){root.innerHTML='<div class="liquidity-map-empty">Chưa có đủ dữ liệu hợp lệ để vẽ bản đồ thanh khoản.</div>';return;}const compact=width<520,L=compact?58:82,R=20,T=58,B=compact?100:88,plotW=width-L-R,plotH=height-T-B,spreads=allPoints.map(p=>Math.max(Number(p.median_spread_bps)||0,.01)),depths=allPoints.map(p=>Number(p.median_total_depth_value)),minS=Math.min(...spreads),maxS=Math.max(...spreads),minD=Math.min(...depths),maxD=Math.max(...depths),xTicksAll=mapNiceTicks(minS,maxS),yTicksAll=mapNiceTicks(minD,maxD),lowerX=xTicksAll.filter(v=>v<minS),upperX=xTicksAll.filter(v=>v>maxS),lowerY=yTicksAll.filter(v=>v<minD),upperY=yTicksAll.filter(v=>v>maxD),xMin=lowerX.slice(-1)[0]||minS/2,xMax=upperX[0]||maxS*2,yMin=lowerY.slice(-1)[0]||minD/2,yMax=upperY[0]||maxD*2;const lx0=Math.log10(Math.max(xMin,.001)),lx1=Math.log10(Math.max(xMax,xMin*1.01)),ly0=Math.log10(Math.max(yMin,.001)),ly1=Math.log10(Math.max(yMax,yMin*1.01)),xAt=v=>L+(Math.log10(Math.max(Number(v)||.01,xMin))-lx0)/(lx1-lx0)*plotW,yAt=v=>T+(ly1-Math.log10(Math.max(Number(v)||.01,yMin)))/(ly1-ly0)*plotH,medianSpread=Number(data.spread_median)||0,medianDepth=Number(data.depth_median)||0,midX=xAt(Math.max(medianSpread,xMin)),midY=yAt(Math.max(medianDepth,yMin));let svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" role="img" aria-label="Biểu đồ spread và độ sâu sổ lệnh cổ phiếu">`;svg+=`<rect x="${L}" y="${T}" width="${Math.max(0,midX-L)}" height="${Math.max(0,midY-T)}" fill="#e5f4e9"/><rect x="${midX}" y="${midY}" width="${Math.max(0,width-R-midX)}" height="${Math.max(0,height-B-midY)}" fill="#fbe9e7"/>`;
    const xVisibleTicks=[];for(const v of xTicksAll.filter(v=>v>=xMin&&v<=xMax)){const px=xAt(v),gap=compact?48:58;if(!xVisibleTicks.length||px-xAt(xVisibleTicks[xVisibleTicks.length-1])>=gap)xVisibleTicks.push(v);}for(const v of xVisibleTicks){const x=xAt(v);svg+=`<line x1="${x}" y1="${T}" x2="${x}" y2="${height-B}" stroke="#dde7df" pointer-events="none"/><text x="${x}" y="${height-B+20}" text-anchor="middle">${num(v,v<10?1:0)}</text>`;}for(const v of yTicksAll.filter(v=>v>=yMin&&v<=yMax)){const y=yAt(v),label=v>=1e9?`${num(v/1e9,1)} tỷ`:v>=1e6?`${num(v/1e6,0)} tr`:num(v,0);svg+=`<line x1="${L}" y1="${y}" x2="${width-R}" y2="${y}" stroke="#dde7df" pointer-events="none"/><text x="${L-9}" y="${y+4}" text-anchor="end">${label}</text>`;}svg+=`<line x1="${midX}" y1="${T}" x2="${midX}" y2="${height-B}" stroke="#627b6d" stroke-dasharray="5 4" pointer-events="none"/><line x1="${L}" y1="${midY}" x2="${width-R}" y2="${midY}" stroke="#627b6d" stroke-dasharray="5 4" pointer-events="none"/><text x="${L+8}" y="${T+16}" class="map-zone-label" pointer-events="none">Spread hẹp · độ sâu cao</text><text x="${L+8}" y="${height-B-8}" class="map-zone-label" pointer-events="none">Spread rộng · độ sâu thấp</text><g class="map-median-badge" pointer-events="none"><rect x="${Math.max(L,width-R-236)}" y="8" width="228" height="21" rx="5"/><line x1="${Math.max(L,width-R-226)}" y1="18" x2="${Math.max(L,width-R-212)}" y2="18"/><text x="${Math.max(L,width-R-206)}" y="22">Trung vị spread: ${num(medianSpread,1)} bps</text><rect x="${Math.max(L,width-R-236)}" y="32" width="228" height="21" rx="5"/><line x1="${Math.max(L,width-R-226)}" y1="42" x2="${Math.max(L,width-R-212)}" y2="42"/><text x="${Math.max(L,width-R-206)}" y="46">Trung vị độ sâu: ${num(medianDepth/1e6,1)} tr</text></g><text x="${L+plotW/2}" y="${height-48}" text-anchor="middle" class="map-axis-title">Spread (bps) · thấp hơn là tốt hơn</text><text x="${L+plotW/2}" y="${height-28}" text-anchor="middle" class="map-axis-subtitle">Độ sâu top 3 (đồng × cổ phiếu) · cao hơn là tốt hơn</text>`;
    const candidates=[],byDepth=[...points].sort((a,b)=>Number(b.median_total_depth_value)-Number(a.median_total_depth_value)).slice(0,5),bySpread=[...points].sort((a,b)=>Number(b.median_spread_bps)-Number(a.median_spread_bps)).slice(0,5);if(liquidityMapState.selected){const selected=points.find(p=>mapSymbol(p.symbol)===liquidityMapState.selected);if(selected)candidates.push(selected);}for(const p of [...byDepth,...bySpread])if(!candidates.some(x=>x.symbol===p.symbol))candidates.push(p);const labelBoxes=[],rendered=[],colors={good:'#078445',bad:'#c9413a',mixed:'#78858b'};
    for(const p of points){const group=liquidityMapGroup(p);if(liquidityMapState.hidden.has(group))continue;const rawX=Number(p.median_spread_bps),x=xAt(rawX),y=yAt(p.median_total_depth_value),oneTick=Math.abs(Number(p.median_spread_ticks)-1)<1e-6,selected=mapSymbol(p.symbol)===liquidityMapState.selected,color=colors[group];rendered.push({x,y,point:p,root});const shape=oneTick?`<circle cx="${x}" cy="${y}" r="${selected?8:6}" fill="white" stroke="${selected?'#f3a712':color}" stroke-width="${selected?3:2}"/>`:`<circle cx="${x}" cy="${y}" r="${selected?8:6}" fill="${color}" stroke="${selected?'#f3a712':'white'}" stroke-width="${selected?3:1.5}"/>`;svg+=`<g data-map-point="${esc(p.symbol)}" tabindex="0" role="button" aria-label="${esc(p.symbol)} · spread ${num(rawX,2)} bps · độ sâu ${num(p.median_total_depth_value,0)}">${shape}</g>`;}
    for(const p of candidates){if(liquidityMapState.hidden.has(liquidityMapGroup(p)))continue;const x=xAt(p.median_spread_bps),y=yAt(p.median_total_depth_value),label=String(p.symbol),w=label.length*8+8,positions=[[x+9,y-8],[x+9,y+18],[x-w-8,y-8],[x-w-8,y+18],[x-w/2,y-13],[x-w/2,y+24],[x+12,y-22],[x-w-12,y-22]];let chosen=null;for(const [lx,ly] of positions){const bx=Math.max(L,Math.min(width-R-w,lx)),by=Math.max(T+12,Math.min(height-B-3,ly)),box={x:bx,y:by-12,w,h:16};if(!labelBoxes.some(q=>box.x<q.x+q.w+3&&box.x+box.w+3>q.x&&box.y<q.y+q.h+2&&box.y+box.h+2>q.y)){chosen={...box,label};labelBoxes.push(box);break;}}if(chosen)svg+=`<text x="${chosen.x}" y="${chosen.y+12}" class="map-symbol-label" pointer-events="none">${esc(chosen.label)}</text>`;}svg+='</svg>';root.innerHTML=svg;liquidityMapState.points.push(...rendered);}
  function renderLiquidityMap(data){liquidityMapState.data=data;liquidityMapState.points=[];const main=document.querySelector('#liquidity-map'),expanded=document.querySelector('#liquidity-map-expanded');if(main)makeLiquidityMapSvg(main,data);if(expanded&&!document.querySelector('#liquidity-map-modal')?.hidden)makeLiquidityMapSvg(expanded,data);renderLiquidityHighlights(data.points||[]);const legend=document.querySelector('#liquidity-map-legend');if(legend&&!legend.dataset.bound){legend.dataset.bound='1';legend.innerHTML=[['good','Tốt · spread hẹp, độ sâu cao'],['bad','Kém · spread rộng, độ sâu thấp'],['mixed','Hỗn hợp']].map(([key,label])=>`<button type="button" class="liquidity-map-legend-item ${key}" data-map-group="${key}" aria-pressed="true"><i></i>${label}</button>`).join('')+'<span class="liquidity-map-one-tick"><i></i>Vòng rỗng: spread trung vị bằng 1 bước giá</span>';}
    const note=document.querySelector('#liquidity-map-note'),renderLimit=(data.points||[]).length>500?' · bản đồ hiển thị tối đa 500 điểm để giữ giao diện mượt':'',sampleRule=` · ngưỡng mẫu ${num(data.minimum_samples||15,0)} bar/${num(data.minimum_snapshots||100,0)} snapshot`;if(note)note.textContent=data.history_fallback?`${(data.points||[]).length} mã đủ mẫu · dữ liệu bar SSI đã lưu từ ${formatVnDate(data.history_from)} đến ${formatVnDate(data.history_to)} (${num(Math.max(1,Math.round((data.history_session_count||1)),0))} phiên) · rê/chạm để xem chi tiết.${sampleRule}${renderLimit}`:`${(data.points||[]).length} mã đủ mẫu · cửa sổ chung ${num(data.window_minutes,0)} phút · rê/chạm để xem chi tiết.${sampleRule}${renderLimit}`;}
  function bindLiquidityMapRoot(root){if(!root||root.dataset.bound==='1')return;root.dataset.bound='1';root.addEventListener('pointermove',event=>{if(event.pointerType==='touch')return;liquidityMapState.hovering=true;const hit=nearestLiquidityPoint(event,root);if(hit)showLiquidityMapTooltip(hit.point,event);else hideLiquidityMapTooltip();});root.addEventListener('pointerleave',()=>{liquidityMapState.hovering=false;hideLiquidityMapTooltip();});root.addEventListener('pointerdown',event=>{if(event.pointerType!=='touch')return;liquidityMapState.hovering=true;const hit=nearestLiquidityPoint(event,root);if(hit){const now=Date.now(),previous=liquidityMapState.touchTap,symbol=hit.point.symbol;liquidityMapState.touchTap={symbol,at:now,secondTap:!!previous&&previous.symbol===symbol&&now-previous.at<1600};showLiquidityMapTooltip(hit.point,event);}setTimeout(()=>{liquidityMapState.hovering=false;},1200);});root.addEventListener('click',event=>{const point=event.target.closest('[data-map-point]');if(!point)return;if(event.pointerType==='touch'&&liquidityMapState.touchTap?.symbol===point.dataset.mapPoint){if(!liquidityMapState.touchTap.secondTap)return;liquidityMapState.touchTap=null;}openLiquiditySymbol(point.dataset.mapPoint);});root.addEventListener('keydown',event=>{const point=event.target.closest('[data-map-point]');if(point&&(event.key==='Enter'||event.key===' ')){event.preventDefault();openLiquiditySymbol(point.dataset.mapPoint);}});}
  function initLiquidityMap(){const main=document.querySelector('#liquidity-map'),expanded=document.querySelector('#liquidity-map-expanded'),search=document.querySelector('#liquidity-map-search'),modal=document.querySelector('#liquidity-map-modal');bindLiquidityMapRoot(main);bindLiquidityMapRoot(expanded);if(!liquidityMapState.observer&&window.ResizeObserver){liquidityMapState.observer=new ResizeObserver(entries=>{if(!liquidityMapState.data)return;for(const entry of entries){const root=entry.target;if(root.clientWidth&&root.clientHeight){liquidityMapState.points=liquidityMapState.points.filter(p=>p.root!==root);makeLiquidityMapSvg(root,liquidityMapState.data);}}});if(main)liquidityMapState.observer.observe(main);if(expanded)liquidityMapState.observer.observe(expanded);}if(search&&!search.dataset.bound){search.dataset.bound='1';search.addEventListener('input',()=>{const term=mapSymbol(search.value),matches=(liquidityMapState.data?.points||[]).filter(p=>mapSymbol(p.symbol).startsWith(term)||(p.name||'').toLocaleUpperCase('vi').includes(term));liquidityMapState.selected=term&&matches.length===1?mapSymbol(matches[0].symbol):term&&matches.some(p=>mapSymbol(p.symbol)===term)?term:'';renderLiquidityMap(liquidityMapState.data||{points:[]});});}if(!document.body.dataset.liquidityMapBound){document.body.dataset.liquidityMapBound='1';document.addEventListener('click',event=>{const group=event.target.closest('[data-map-group]'),select=event.target.closest('[data-map-select]');if(group){const key=group.dataset.mapGroup;liquidityMapState.hidden.has(key)?liquidityMapState.hidden.delete(key):liquidityMapState.hidden.add(key);group.setAttribute('aria-pressed',String(!liquidityMapState.hidden.has(key)));renderLiquidityMap(liquidityMapState.data||{points:[]});return;}if(select){liquidityMapState.selected=mapSymbol(select.dataset.mapSelect);const input=document.querySelector('#liquidity-map-search');if(input)input.value=liquidityMapState.selected;renderLiquidityMap(liquidityMapState.data||{points:[]});return;}if(event.target.closest('[data-map-reset]')){liquidityMapState.selected='';liquidityMapState.hidden.clear();const input=document.querySelector('#liquidity-map-search');if(input)input.value='';document.querySelectorAll('[data-map-group]').forEach(b=>b.setAttribute('aria-pressed','true'));renderLiquidityMap(liquidityMapState.data||{points:[]});return;}if(event.target.closest('[data-map-zoom]')){if(modal){modal.hidden=false;document.body.classList.add('liquidity-map-modal-open');if(liquidityMapState.data)makeLiquidityMapSvg(expanded,liquidityMapState.data);}return;}if(event.target.closest('[data-map-close]')||event.target===modal){if(modal)modal.hidden=true;document.body.classList.remove('liquidity-map-modal-open');hideLiquidityMapTooltip();}});document.addEventListener('keydown',event=>{if(event.key==='Escape'&&modal&&!modal.hidden){modal.hidden=true;document.body.classList.remove('liquidity-map-modal-open');hideLiquidityMapTooltip();}});}}
  function intradayChart(data,marketStatus=null){const node=document.querySelector('#intraday-profile'),note=document.querySelector('#intraday-profile-note');if(!node)return;const profile=data.profile||[];if(!profile.length){node.innerHTML='<div class="empty-state">Chưa có thanh dữ liệu một phút (bar). Dữ liệu này sẽ xuất hiện sau khi bộ thu thập lưu liên tục trong phiên giao dịch.</div>';if(note)note.textContent=data.note||'';return;}const last=profile.at(-1)?.minute,rawLast=String(last||''),hasFullDate=/^\d{4}-\d{2}-\d{2}/.test(rawLast),persistedAt=marketStatus?.last_persisted_at||marketStatus?.last_data_at||marketStatus?.meta?.data_as_of||'',barDate=data.session_date||(hasFullDate?rawLast.slice(0,10):String(persistedAt).slice(0,10)),barDateLabel=barDate?formatVnDate(barDate):'chưa rõ ngày',lastTime=last?(hasFullDate?formatVnTime(last):rawLast.slice(0,5)):'—';const chartRows=profile.map(p=>({minute:/^\d{4}-\d{2}-\d{2}/.test(String(p.minute||''))?p.minute:(barDate?`${barDate}T${String(p.minute).slice(0,5)}:00+07:00`:p.minute),spread_bps:p.median_spread_bps,sample_count:p.symbols_count}));lineChart(node,[{name:'Trung vị spread theo phút',rows:chartRows,color:'#008A45'}],'spread_bps','Trung vị spread toàn thị trường theo phút');const latestDate=marketStatus?.session_date||marketStatus?.meta?.session_date,availability=marketStatus?.market_state==='CLOSED'&&latestDate&&barDate&&latestDate!==barDate?` Ngoài phiên: bar thanh khoản cuối đã lưu thuộc phiên ${barDateLabel}, cập nhật đến ${lastTime} ngày ${barDateLabel}; chưa có bar đã lưu cho phiên ${formatVnDate(latestDate)}.`:'';if(note)note.textContent=`Nguồn ${sourceName(data.source)} · bar SSI đã lưu đến ${lastTime} ngày ${barDateLabel} · mỗi điểm là trung vị spread bar 1 phút giữa các mã có bar hợp lệ; số mã tham gia hiện khi rê chuột. ${data.note||''}${availability}`;}
  function marketScatter(rows){
    const node=document.querySelector('#liquidity-map'),note=document.querySelector('#liquidity-map-note');if(!node)return;
    const points=(rows||[]).filter(r=>Number.isFinite(Number(r.change_pct))&&Number(r.traded_value)>0).slice(0,25);
    if(!points.length){node.innerHTML='<div class="empty-state">SSI chưa có OHLC đủ hai phiên để so sánh.</div>';return;}
    const W=900,H=330,L=82,R=30,T=24,B=68,px=W-L-R,py=H-T-B;
    const xs=points.map(p=>Number(p.change_pct)),ys=points.map(p=>Number(p.traded_value)/1e9);
    const xt=niceTicks(Math.min(...xs),Math.max(...xs),5),yt=niceTicks(0,Math.max(...ys),4),xmin=xt[0],xmax=xt[xt.length-1],ymin=0,ymax=yt[yt.length-1]||1,dx=xmax-xmin||1,dy=ymax-ymin||1;
    let svg='<svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="Thay đổi giá và giá trị giao dịch của nhóm 25 mã dẫn đầu thanh khoản theo OHLC ngày SSI">';
    for(const value of yt){const y=T+(ymax-value)/dy*py;svg+=`<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" stroke="#e2ebe4"/><text x="${L-9}" y="${y+4}" text-anchor="end" fill="#40594a" font-size="10">${num(value,value<10?1:0)}</text>`;}
    for(const value of xt){const x=L+(value-xmin)/dx*px;svg+=`<line x1="${x}" y1="${T}" x2="${x}" y2="${H-B}" stroke="#edf1ed"/><text x="${x}" y="${H-B+16}" text-anchor="middle" fill="#40594a" font-size="10">${num(value,value<10?1:0)}%</text>`;}
    for(const p of points){const change=Number(p.change_pct),turnover=Number(p.traded_value)/1e9,x=L+(change-xmin)/dx*px,y=T+(ymax-turnover)/dy*py,color=change<0?'#D84A42':'#008A45';svg+=`<circle cx="${x}" cy="${y}" r="6" fill="${color}" fill-opacity=".86" stroke="white" stroke-width="2"><title>${esc(p.symbol)} · ${num(change,2)}% · ${num(turnover,2)} tỷ đồng · ${esc(formatVnDate(p.trading_date))}</title></circle><text x="${x+8}" y="${y+4}" fill="#17382a" font-size="10">${esc(p.symbol)}</text>`;}
    svg+=`<text x="${L+px/2}" y="${H-8}" text-anchor="middle" fill="#40594a" font-size="11">Thay đổi đóng cửa so với phiên trước (%) · trục X</text><text x="14" y="${T-9}" fill="#40594a" font-size="10">Giá trị giao dịch (tỷ đồng) · trục Y</text></svg>`;
    node.innerHTML=svg;if(note)note.textContent='Mỗi điểm là một mã trong top 25 mã theo giá trị giao dịch OHLC ngày SSI, không phải toàn bộ danh sách. X là phần trăm thay đổi đóng cửa; Y là giá trị giao dịch (tỷ đồng). Xanh tăng, đỏ giảm; không biểu thị độ sâu sổ lệnh.';
  }
  let liquidityMapCache=null,liquidityMapFetchedAt=0,liquidityMapRequest=null,liquidityMapRequestKey='',liquidityMapCacheKey='';
  document.addEventListener('sli-market-data-changed',()=>{marketHistoryCache=null;marketHistoryFetchedAt=0;marketHistoryCacheKey='';savedLeadersCache=null;savedLeadersCacheKey='';savedLeadersFetchedAt=0;liquidityMapCache=null;liquidityMapFetchedAt=0;spreadProfileCache.clear();marketLiquidityPayloadCache.clear();overviewDataStore.cache.clear();});
  function renderMarketLiquidityChart(){
    const host=document.querySelector('#market-liquidity-chart'),data=marketLiquidityPayload;if(!host)return;
    if(!data?.points?.length){host.style.height='128px';host.style.minHeight='120px';host.innerHTML=`<div class="empty-state">${esc(data?.note||'Chưa có TradeMessage SSI đã lưu để vẽ thanh khoản.')}</div>`;marketLiquiditySignature='';return;}
    const rect=host.getBoundingClientRect(),W=Math.max(320,Math.floor(rect.width||760)),H=Math.max(240,Math.floor(rect.height||310)),L=W<480?48:62,R=18,T=30,B=48,points=data.points;
    const values=points.flatMap(p=>[Number(p.current_value)||0,p.average5_value==null?null:Number(p.average5_value)]).filter(v=>v!=null),max=Math.max(...values,0),ticks=niceTicks(0,max||1,4),yMax=ticks.at(-1)||1,x=i=>L+(points.length===1?.5:i/(points.length-1))*(W-L-R),y=v=>T+(yMax-Number(v||0))/yMax*(H-T-B);
    const signature=JSON.stringify([data.board,data.session_date,W,H,data.sessions_used,points.map(p=>[p.minute,p.current_value,p.average5_value])]);if(signature===marketLiquiditySignature)return;marketLiquiditySignature=signature;
    const grid=ticks.map(value=>{const yy=y(value);return `<line x1="${L}" y1="${yy}" x2="${W-R}" y2="${yy}" class="market-liquidity-grid"/><text x="${L-8}" y="${yy+4}" text-anchor="end">${num(value,1)}</text>`}).join('');
    const path=key=>{const valid=points.map((p,i)=>p[key]==null?null:[x(i),y(p[key])]).filter(Boolean);return valid.map((p,i)=>`${i?'L':'M'}${p[0]},${p[1]}`).join(' ');};
    const currentPath=path('current_value'),averagePath=path('average5_value');
    const labels=[];const labelCount=Math.min(5,points.length);for(let n=0;n<labelCount;n++){const i=labelCount===1?0:Math.round(n*(points.length-1)/(labelCount-1)),anchor=n===0?'start':n===labelCount-1?'end':'middle',label=String(points[i].minute||'').slice(11,16);labels.push(`<text x="${x(i)}" y="${H-20}" text-anchor="${anchor}">${esc(label)}</text>`);}
    const hitTargets=points.map((p,i)=>`<rect class="market-liquidity-hover" data-index="${i}" x="${Math.max(L,x(i)-(W-L-R)/points.length/2)}" y="${T}" width="${Math.max(2,(W-L-R)/points.length)}" height="${H-T-B}" fill="transparent" tabindex="0"><title>${esc(String(p.minute).slice(11,16))}</title></rect>`).join('');
    host.style.height='310px';host.style.minHeight='270px';host.innerHTML=`<svg class="market-liquidity-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="GTGD lũy kế sàn ${esc(data.board)} so với trung bình ${num(data.sessions_used,0)} phiên trước"><text x="${L}" y="17" class="market-liquidity-axis-title">GTGD lũy kế sàn ${esc(data.board)} · ${esc(data.unit)}</text>${grid}<path d="${currentPath}" class="market-liquidity-current-line"/><path d="${averagePath}" class="market-liquidity-average-line"/>${labels}<text x="${L+(W-L-R)/2}" y="${H-4}" text-anchor="middle">Thời gian · phiên ${esc(formatVnDate(data.session_date))} · giờ Việt Nam</text>${hitTargets}</svg>`;
    let tip=document.querySelector('#market-liquidity-tooltip');if(!tip){tip=document.createElement('div');tip.id='market-liquidity-tooltip';tip.className='turnover-tooltip';tip.hidden=true;document.body.appendChild(tip);}
    host.querySelectorAll('.market-liquidity-hover').forEach(target=>{const show=event=>{const p=points[Number(target.dataset.index)];if(!p)return;tip.innerHTML=`<b>${formatVnDate(data.session_date)} ${esc(String(p.minute).slice(11,16))}</b><br><span class="market-tooltip-blue">GTGD từ đầu phiên:</span> <strong>${num(p.current_value,2)} ${esc(data.unit)}</strong><br><span class="market-tooltip-orange">GTGD trung bình ${num(data.sessions_used,0)} phiên:</span> <strong>${p.average5_value==null?'Chưa đủ dữ liệu':`${num(p.average5_value,2)} ${esc(data.unit)}`}</strong><br>${num(p.trade_count,0)} khớp lệnh`;tip.hidden=false;const left=Math.min(event.clientX+14,window.innerWidth-tip.offsetWidth-12),top=Math.max(70,Math.min(event.clientY+14,window.innerHeight-tip.offsetHeight-12));tip.style.left=left+'px';tip.style.top=top+'px';};target.addEventListener('pointermove',show);target.addEventListener('pointerdown',show);target.addEventListener('focus',event=>show({clientX:Math.min(window.innerWidth-320,host.getBoundingClientRect().left+host.clientWidth/2),clientY:host.getBoundingClientRect().top+80}));target.addEventListener('pointerleave',()=>{tip.hidden=true;});target.addEventListener('blur',()=>{tip.hidden=true;});});
    if(!marketLiquidityResizeObserver&&window.ResizeObserver){marketLiquidityResizeObserver=new ResizeObserver(()=>{marketLiquiditySignature='';renderMarketLiquidityChart();});marketLiquidityResizeObserver.observe(host);}
  }
  let marketLiquidityRequest=0;
  function applyMarketLiquidityBaseline(board,sessionDate,baseline){
    if(!marketLiquidityPayload||marketLiquidityBoard!==board||marketLiquidityPayload.session_date!==sessionDate)return;
    const byMinute=new Map((baseline.points||[]).map(point=>[String(point.minute).slice(11,16),point.average5_value]));
    marketLiquidityPayload={...marketLiquidityPayload,sessions_used:baseline.sessions_used||0,comparison_sessions:baseline.comparison_sessions||[],baseline_pending:false,
      points:marketLiquidityPayload.points.map(point=>({...point,average5_value:byMinute.get(String(point.minute).slice(11,16))??null}))};
    marketLiquiditySignature='';renderMarketLiquidityChart();
    const session=document.querySelector('#market-liquidity-session');if(session)session.textContent=`Sàn ${board} · Phiên ${formatVnDate(sessionDate)} · ${num(baseline.sessions_used,0)}/5 phiên tham chiếu`;
    const note=document.querySelector('#market-liquidity-note');if(note){const used=(baseline.comparison_sessions||[]).join(', '),missing=(baseline.missing_reference_sessions||[]).join(', ');note.textContent=`Nguồn SSI FastConnect · ${marketLiquidityPayload.note||''} Mỗi phiên được tính khi có ít nhất một TradeMessage hợp lệ trong khung liên tục; ${num(baseline.sessions_used,0)}/5 không phải tỷ lệ phủ dữ liệu cả phiên.${used?` Có dữ liệu: ${used}.`:''}${missing?` Chưa có dữ liệu hợp lệ: ${missing}.`:''}`;}
  }
  function loadMarketLiquidityBaseline(board,data){
    if(!data?.session_date||!data.points?.length)return;
    const key=`${board}|${data.session_date}|${data.scale||1e9}`,cached=marketLiquidityBaselineCache.get(key);
    if(cached){applyMarketLiquidityBaseline(board,data.session_date,cached);return;}
    if(Date.now()<(marketLiquidityBaselineRetryAfter.get(key)||0))return;
    if(marketLiquidityBaselineRequests.has(key))return;
    const promise=call(`/api/market-liquidity-baseline?board=${encodeURIComponent(board)}&session_date=${encodeURIComponent(data.session_date)}&scale=${encodeURIComponent(data.scale||1e9)}`,{noStore:true,cache:'no-store'})
      .then(baseline=>{marketLiquidityBaselineCache.set(key,baseline);marketLiquidityBaselineRetryAfter.delete(key);applyMarketLiquidityBaseline(board,data.session_date,baseline);})
      .catch(()=>{marketLiquidityBaselineRetryAfter.set(key,Date.now()+15000);const session=document.querySelector('#market-liquidity-session');if(session&&marketLiquidityBoard===board)session.textContent=`Phiên ${formatVnDate(data.session_date)} · đang có đường hiện tại; sẽ tự thử lại phần tham chiếu`;})
      .finally(()=>marketLiquidityBaselineRequests.delete(key));
    marketLiquidityBaselineRequests.set(key,promise);
  }
  async function loadMarketLiquidity(marketStatus=null,force=false){
    const host=document.querySelector('#market-liquidity-chart');if(!host)return;
    const board=document.querySelector('#market-liquidity-board')?.value||'HOSE',inSession=['IN_SESSION','LUNCH_BREAK'].includes(marketStatus?.market_state),ttl=inSession?4000:30000;
    if(marketLiquidityPayload&&marketLiquidityBoard===board&&!force&&Date.now()-marketLiquidityFetchedAt<ttl){renderMarketLiquidityChart();loadMarketLiquidityBaseline(board,marketLiquidityPayload);return;}
    const boardChanged=marketLiquidityBoard!==board,requestId=++marketLiquidityRequest,cachedBoard=marketLiquidityPayloadCache.get(board);
    if(boardChanged){marketLiquidityPayload=cachedBoard?.payload||null;marketLiquidityFetchedAt=cachedBoard?.fetchedAt||0;marketLiquiditySignature='';}
    marketLiquidityBoard=board;host.setAttribute('aria-busy','true');
    if(marketLiquidityPayload)renderMarketLiquidityChart();
    else{host.style.height='128px';host.style.minHeight='120px';host.innerHTML=`<div class="empty-state">Đang tải dữ liệu GTGD sàn ${esc(board)} từ TradeMessage SSI…</div>`;}
    const session=document.querySelector('#market-liquidity-session');if(session)session.textContent=`Sàn ${board} · ${marketLiquidityPayload?'đang làm mới dữ liệu':'đang tải phiên…'}`;
    try{
      const data=await call(`/api/market-liquidity-intraday?board=${encodeURIComponent(board)}`,{noStore:true,cache:'no-store'});
      if(requestId!==marketLiquidityRequest||board!==(document.querySelector('#market-liquidity-board')?.value||'HOSE'))return;
      marketLiquidityPayload=data;marketLiquidityBoard=board;marketLiquidityFetchedAt=Date.now();marketLiquidityPayloadCache.set(board,{payload:data,fetchedAt:marketLiquidityFetchedAt});marketLiquiditySignature='';renderMarketLiquidityChart();
      if(session)session.textContent=data.session_date?`Sàn ${board} · Phiên ${formatVnDate(data.session_date)}${inSession?' · đang giao dịch':' · đã đóng cửa'} · đang tải tham chiếu`:`Sàn ${board} · chưa có phiên dữ liệu`;
      const note=document.querySelector('#market-liquidity-note');if(note)note.textContent=`Nguồn SSI FastConnect · ${data.note||''}`;
      loadMarketLiquidityBaseline(board,data);
    }catch(error){
      if(requestId!==marketLiquidityRequest)return;
      const hasSameBoardData=Boolean(marketLiquidityPayload&&marketLiquidityBoard===board);
      if(!hasSameBoardData){host.style.height='128px';host.style.minHeight='120px';host.innerHTML=`<div class="empty-state research-retry"><span>Không tải được dữ liệu GTGD sàn ${esc(board)}. Biểu đồ không dùng dữ liệu sàn khác.</span><button type="button" class="button button-secondary" data-retry-market-liquidity>Thử tải lại</button></div>`;}
      if(session)session.textContent=`Sàn ${board} · ${hasSameBoardData?'đang hiển thị dữ liệu đã tải gần nhất':'không tải được dữ liệu'}`;
      const note=document.querySelector('#market-liquidity-note');if(note)note.textContent=hasSameBoardData?`Không làm mới được TradeMessage sàn ${board}; đang giữ bản dữ liệu cùng sàn đã tải trước đó.`:`Không tải được TradeMessage sàn ${board}; biểu đồ của sàn trước đã được ẩn.`;
    }finally{if(requestId===marketLiquidityRequest)host.removeAttribute('aria-busy');}
  }

  async function loadResearchPanels(sharedProfile=null,windowMinutes=60,marketStatus=null,options={}){
    const mapNode=document.querySelector('#liquidity-map'),mapNote=document.querySelector('#liquidity-map-note');
    let profile=sharedProfile;
    const range=overviewDateParams();
    const explicitHistory=overviewDataStore.filters.preset!=='latest';
    const mapPanel=mapNode?.closest('.panel'),mapTitle=mapPanel?.querySelector('.panel-heading h2'),mapDescription=mapPanel?.querySelector('.panel-heading p');
    const completedDate=latestCompletedOverviewDate(marketStatus,overviewDataStore.bounds),mapWindow=Math.max(15,Math.min(390,Number(windowMinutes)||60)),mapQuery=explicitHistory?(range.query||''):`&session_date=${encodeURIComponent(completedDate||'')}`;
    const mapCacheKey=explicitHistory?`${range.from}|${range.to}|${range.board}|history`:`${completedDate||''}|${range.board}|${mapWindow}`;
    if(mapTitle)mapTitle.textContent='Bản đồ thanh khoản';
    if(mapDescription)mapDescription.textContent=explicitHistory?`Spread và độ sâu từ bar đã hoàn tất · ${range.from||'đầu dữ liệu'} đến ${range.to||'mới nhất'}`:`Spread và độ sâu từ ${mapWindow} phút cuối của phiên gần nhất đã lưu`;
    const mapTask=options.map?(async()=>{try{
      initLiquidityMap();
      if(!explicitHistory&&!completedDate){if(mapNode)mapNode.innerHTML='<div class="empty-state">Chưa xác định được phiên SSI đã hoàn tất gần nhất.</div>';return;}
      const mapRefreshMs=300000;
      const refreshMap=!liquidityMapState.hovering&&(!liquidityMapCache||liquidityMapCacheKey!==mapCacheKey||Date.now()-liquidityMapFetchedAt>mapRefreshMs);
      if(refreshMap){
        if(!liquidityMapRequest||liquidityMapRequestKey!==mapCacheKey){
          const requestKey=mapCacheKey;
          if(mapNode){mapNode.setAttribute('aria-busy','true');mapNode.innerHTML='<div class="liquidity-map-empty">Đang tải dữ liệu bản đồ SSI…</div>';}
          const pending=call(`/api/liquidity-map?window_minutes=${mapWindow}${mapQuery}`)
            .then(data=>{if(liquidityMapRequestKey===requestKey){liquidityMapCache=data;liquidityMapFetchedAt=Date.now();liquidityMapCacheKey=requestKey;}return data;})
            .finally(()=>{if(liquidityMapRequest===pending){liquidityMapRequest=null;liquidityMapRequestKey='';if(mapNode)mapNode.removeAttribute('aria-busy');}});
          liquidityMapRequest=pending;liquidityMapRequestKey=requestKey;
        }
        await liquidityMapRequest;
        if(liquidityMapCacheKey!==mapCacheKey)return;
      }
      if(liquidityMapCache.points?.length){if(refreshMap||!liquidityMapState.data)renderLiquidityMap(liquidityMapCache);}
      else{if(mapNode)mapNode.innerHTML=`<div class="empty-state">Chưa có đủ mẫu để lập bản đồ. Cần ít nhất ${num(liquidityMapCache.minimum_samples||15,0)} bar đã hoàn tất và ${num(liquidityMapCache.minimum_snapshots||100,0)} snapshot trong cùng cửa sổ.</div>`;if(mapNote)mapNote.textContent=`Đủ điều kiện: ${num(liquidityMapCache.eligible_symbols||0,0)} mã; tối thiểu ${num(liquidityMapCache.minimum_samples||15,0)} bar và ${num(liquidityMapCache.minimum_snapshots||100,0)} snapshot.`;}
    }catch(error){
      if(mapNode)mapNode.innerHTML=`<div class="empty-state research-retry"><span>Bản đồ thanh khoản chưa tải được. Các biểu đồ khác vẫn hoạt động.</span><button type="button" class="button button-secondary" data-retry-liquidity-map>Thử lại</button></div>`;
      if(mapNote)mapNote.textContent='Bản đồ dùng dữ liệu bar một phút đã hoàn tất và bị giới hạn theo cửa sổ thời gian để tránh truy vấn toàn bộ lịch sử.';
      liquidityMapFetchedAt=0;
    }})():Promise.resolve();
    // The saved-map tab is a standalone historical view. Do not fan out into
    // unrelated OHLC, spread-profile, and market-turnover queries when it opens.
    if(options.map){await mapTask;return;}
    const profileQuery=chartHistoryMode.spread?(range.query||latestSessionQuery):latestSessionQuery,selectedSymbol=document.querySelector('#overview-symbol')?.value||'__all__';
    const profileTask=profile?Promise.resolve(profile):completedDate||chartHistoryMode.spread?call(`/api/intraday-profile?window_minutes=390${profileQuery}${selectedSymbol!=='__all__'?'&symbol='+encodeURIComponent(selectedSymbol):''}`).catch(()=>({profile:[],note:'Chưa tải được các bar lịch sử đã hoàn tất.'})):Promise.resolve({profile:[],note:'Chưa xác định được phiên SSI đã hoàn tất gần nhất.'});
    const now=Date.now();
    const historyTask=(async()=>{if(!marketHistoryCache||marketHistoryCacheKey!==historyKey||now-marketHistoryFetchedAt>60000){try{
      if(explicitHistory){
        const breadthData=await call(`/api/market-breadth?limit=500${range.query}`),asOf=breadthData.latest_trading_date||range.to||'',asOfQuery=asOf?`&as_of=${encodeURIComponent(asOf)}`:'';
        const leadersData=await call(`/api/market-leaders?limit=25${asOfQuery}`);marketHistoryCache=[leadersData,breadthData];
      }else{
        const asOf=marketStatus?.latest_historical_date||range.to||'',asOfQuery=asOf?`&as_of=${encodeURIComponent(asOf)}`:'';
        const leadersData=await call(`/api/market-leaders?limit=25${asOfQuery}`);marketHistoryCache=[leadersData,{rows:[],latest_trading_date:leadersData.latest_trading_date||leadersData.as_of_date||asOf}];
      }
      marketHistoryCacheKey=historyKey;marketHistoryFetchedAt=now;
    }catch{marketHistoryCache=[{rows:[]},{rows:[]}];}}})();
    const [profileResult]=await Promise.all([profileTask,mapTask,historyTask,loadMarketLiquidity(marketStatus)]);profile=profileResult;
    const [leaders,breadth]=marketHistoryCache,rows=leaders.rows||[],latestOhlcDate=leaders.latest_trading_date||leaders.as_of_date||breadth.latest_trading_date||breadth.rows?.at(-1)?.trading_date||'',latestOhlcLabel=latestOhlcDate?formatVnDate(latestOhlcDate):'chưa có ngày dữ liệu';
    const turnover=rows.slice(0,10).map(r=>({...r,turnover_bil:Number(r.traded_value||0)/1e9}));
    bars(document.querySelector('#spread-compare'),turnover,'symbol','turnover_bil','#008A45',v=>num(v,2)+' tỷ đồng');
    const turnoverSubtitle=document.querySelector('#turnover-ranking-subtitle');if(turnoverSubtitle)turnoverSubtitle.textContent=`Phiên OHLC SSI gần nhất: ${latestOhlcLabel} · sắp xếp theo giá trị khớp`;
    const turnoverNote=document.querySelector('#turnover-chart-note');if(turnoverNote)turnoverNote.textContent=`Nguồn OHLC SSI · phiên gần nhất có dữ liệu ${latestOhlcLabel} · 10 mã dẫn đầu theo giá trị giao dịch; nội dung giá nằm trong mục có thể mở rộng bên dưới.`;
    const movers=[...rows].sort((a,b)=>Number(b.change_pct)-Number(a.change_pct)),top=[...movers.slice(0,5),...movers.slice(-5).reverse()];
    bars(document.querySelector('#coverage-chart'),top,'symbol','change_pct','#68A92E',v=>num(v,2)+'%');
    const moversSubtitle=document.querySelector('#movers-ranking-subtitle');if(moversSubtitle)moversSubtitle.textContent=`Phiên OHLC SSI gần nhất: ${latestOhlcLabel} · xét trong nhóm dẫn đầu theo giá trị giao dịch`;
    const coverageNote=document.querySelector('#coverage-note');if(coverageNote)coverageNote.textContent=`OHLC SSI phiên ${latestOhlcLabel} · 5 mã tăng và 5 mã giảm mạnh trong top 25 theo giá trị giao dịch.`;
    syncChartHistoryButtons();
    const profileDescriptionText=chartHistoryMode.spread?`Lịch sử bar 1 phút đã hoàn tất · ${num(profile?.sessions_count||0,0)} phiên · ${range.from||'đầu dữ liệu'} đến ${range.to||'mới nhất'}`:`Phiên lịch sử đã hoàn tất gần nhất${profile?.session_date?` · ${formatVnDate(profile.session_date)}`:''}`;
    const spreadRows=(profile?.profile||[]).map(point=>({minute:point.minute,spread_bps:point.median_spread_bps,sample_count:point.symbols_count})),spreadNode=document.querySelector('#spread-chart');
    if(spreadNode){overviewChartHeading('spread-chart',selectedSymbol==='__all__'?'Spread trung vị toàn bộ mã theo phút':`Spread theo phút · ${selectedSymbol}`,profileDescriptionText);lineChart(spreadNode,[{name:selectedSymbol==='__all__'?'Trung vị giữa các mã':'Mã '+selectedSymbol,rows:spreadRows,color:'#008A45'}],'spread_bps','Spread trung vị (điểm cơ bản, bps)');setChartNote('spread-chart',`Nguồn SSI · ${profileDescriptionText}. Số mã tham gia hiển thị khi rê chuột.`);}
  }
  async function loadSavedOhlcLeaders(status=overviewDataStore.status||state.status||{}){
    const turnoverNode=document.querySelector('#spread-compare'),moversNode=document.querySelector('#coverage-chart');if(!turnoverNode||!moversNode)return;
    const range=overviewDateParams(),explicitHistory=overviewDataStore.filters.preset!=='latest',asOf=explicitHistory?(range.to||''):latestCompletedOverviewDate(status,overviewDataStore.bounds),key=`${asOf}|${range.board||'ALL'}`;
    try{
      let data=savedLeadersCache;
      if(!data||savedLeadersCacheKey!==key||Date.now()-savedLeadersFetchedAt>60000){const query=new URLSearchParams({limit:'25'});if(asOf)query.set('as_of',asOf);if(range.board&&range.board!=='ALL')query.set('board',range.board);data=await call(`/api/market-leaders?${query.toString()}`);savedLeadersCache=data;savedLeadersCacheKey=key;savedLeadersFetchedAt=Date.now();}
      const rows=data.rows||[],date=data.latest_trading_date||data.as_of_date||asOf,label=date?formatVnDate(date):'chưa có ngày dữ liệu';
      bars(turnoverNode,rows.slice(0,10).map(row=>({...row,turnover_bil:Number(row.traded_value||0)/1e9})),'symbol','turnover_bil','#008A45',value=>num(value,2)+' tỷ đồng');
      bars(moversNode,[...rows].sort((a,b)=>Number(b.change_pct)-Number(a.change_pct)).slice(0,5).concat([...rows].sort((a,b)=>Number(a.change_pct)-Number(b.change_pct)).slice(0,5)),'symbol','change_pct','#68A92E',value=>num(value,2)+'%');
      const turnoverSubtitle=document.querySelector('#turnover-ranking-subtitle');if(turnoverSubtitle)turnoverSubtitle.textContent=`Phiên OHLC SSI gần nhất: ${label} · sắp xếp theo giá trị khớp`;
      const turnoverNote=document.querySelector('#turnover-chart-note');if(turnoverNote)turnoverNote.textContent=`Nguồn OHLC SSI · phiên ${label} · 10 mã dẫn đầu theo giá trị giao dịch.`;
      const moversSubtitle=document.querySelector('#movers-ranking-subtitle');if(moversSubtitle)moversSubtitle.textContent=`Phiên OHLC SSI: ${label} · trong nhóm mã đủ dữ liệu`;
      const coverageNote=document.querySelector('#coverage-note');if(coverageNote)coverageNote.textContent=`OHLC SSI phiên ${label} · 5 mã tăng và 5 mã giảm mạnh trong nhóm 25 mã dẫn đầu theo giá trị giao dịch.`;
    }catch{
      for(const node of [turnoverNode,moversNode])node.innerHTML='<div class="empty-state">Chưa tải được dữ liệu OHLC SSI. Hãy chọn lại tab để thử lại.</div>';
    }
  }
  async function enhancedSymbols() {
    if(!symbolsCache||Date.now()-symbolsFetchedAt>300000){symbolsCache=await call('/api/symbols');symbolsFetchedAt=Date.now();}
    const d=symbolsCache;state.symbols=d.symbols||[];securitiesDirectory=d.securities||state.symbols.map(symbol=>({symbol,name_vi:'',board:''}));
    const overview=document.querySelector('#overview-symbol');
    if(overview){overview.innerHTML='<option value="__all__">Tất cả mã</option>';overview.value='__all__';overviewSymbolOptionsReady=false;}
    const detail=document.querySelector('#detail-symbol');
    if(detail){const old=detail.value,requested=new URLSearchParams(location.search).get('symbol'),remembered=localStorage.getItem('sli-detail-symbol'),preferred=[requested,remembered,d.detail_default,old].find(x=>x&&state.symbols.includes(x.toUpperCase())),selected=(preferred||state.symbols[0]||'').toUpperCase();setDetailSelectValue(selected);}
    const search=document.querySelector('#detail-symbol-search');if(search&&detail){if(!detailSearchDirty&&document.activeElement!==search)search.value=detail.value;updateDetailCompanyName();}
  }
  function populateOverviewSymbolOptions(){
    if(overviewSymbolOptionsReady||!state.symbols.length)return;
    const select=document.querySelector('#overview-symbol');if(!select)return;
    const selected=select.value||'__all__';
    select.innerHTML='<option value="__all__">Tất cả mã</option>'+state.symbols.map(symbol=>`<option value="${esc(symbol)}">${esc(symbol)}</option>`).join('');
    select.value=selected;overviewSymbolOptionsReady=true;
  }
  function setDetailSelectValue(symbol){
    const detail=document.querySelector('#detail-symbol');if(!detail)return;
    const selected=String(symbol||'').toUpperCase();
    detail.innerHTML=selected?`<option value="${esc(selected)}">${esc(selected)}</option>`:'';
    if(selected)detail.value=selected;
  }
  function updateDetailCompanyName(){
    const detail=document.querySelector('#detail-symbol'),search=document.querySelector('#detail-symbol-search'),label=document.querySelector('#detail-company-name');
    if(!detail||!label)return;
    const selected=detail.value,profile=securitiesDirectory.find(item=>item.symbol===selected);
    label.textContent=profile?.name_vi?`${profile.name_vi}${profile.board?' · '+profile.board:''}`:'Chưa có tên doanh nghiệp trong danh mục SSI.';
  }
  function renderDetailSuggestions(query=''){
    const box=document.querySelector('#detail-symbol-options'),input=document.querySelector('#detail-symbol-search');if(!box||!input)return;
    const term=query.trim().toLocaleLowerCase('vi');
    const matches=securitiesDirectory.filter(item=>!term||item.symbol.toLowerCase().includes(term)||(item.name_vi||'').toLocaleLowerCase('vi').includes(term)).slice(0,10);
    box.innerHTML=matches.length?matches.map(item=>`<button type="button" class="symbol-suggestion" role="option" aria-selected="false" data-detail-symbol="${esc(item.symbol)}"><strong>${esc(item.symbol)}</strong><span>${esc(item.name_vi||'Chưa có tên trong danh mục')}${item.board?' · '+esc(item.board):''}</span></button>`).join(''):'<div class="symbol-suggestion-empty">Không tìm thấy mã hoặc doanh nghiệp phù hợp.</div>';
    box.classList.remove('hidden');input.setAttribute('aria-expanded','true');
  }
  function chooseDetailSymbol(symbol){
    const detail=document.querySelector('#detail-symbol'),input=document.querySelector('#detail-symbol-search'),box=document.querySelector('#detail-symbol-options');
    if(!detail||!state.symbols.includes(symbol))return;
    setDetailSelectValue(symbol);localStorage.setItem('sli-detail-symbol',symbol);const url=new URL(location.href);url.searchParams.set('symbol',symbol);history.replaceState(null,'',url);if(input)input.value=symbol;detailSearchDirty=false;if(box)box.classList.add('hidden');input?.setAttribute('aria-expanded','false');updateDetailCompanyName();
    detail.dispatchEvent(new Event('change',{bubbles:true}));
  }
  document.addEventListener('focusin',event=>{if(event.target?.id==='detail-symbol-search')renderDetailSuggestions(event.target.value);});
  document.addEventListener('input',event=>{if(event.target?.id==='detail-symbol-search'){detailSearchDirty=true;renderDetailSuggestions(event.target.value);}});
  document.addEventListener('keydown',event=>{
    if(event.target?.id!=='detail-symbol-search')return;
    if(event.key==='Escape'){document.querySelector('#detail-symbol-options')?.classList.add('hidden');event.target.setAttribute('aria-expanded','false');}
    if(event.key==='Enter'){event.preventDefault();const exact=securitiesDirectory.find(item=>item.symbol.toLowerCase()===event.target.value.trim().toLowerCase());const first=document.querySelector('#detail-symbol-options [data-detail-symbol]');if(exact)chooseDetailSymbol(exact.symbol);else if(first)chooseDetailSymbol(first.dataset.detailSymbol);}
    if(event.key==='ArrowDown')document.querySelector('#detail-symbol-options [data-detail-symbol]')?.focus();
  });
  document.addEventListener('click',event=>{
    const option=event.target?.closest?.('[data-detail-symbol]');
    if(option){chooseDetailSymbol(option.dataset.detailSymbol);return;}
    if(!event.target?.closest?.('.detail-symbol-picker')){const box=document.querySelector('#detail-symbol-options'),input=document.querySelector('#detail-symbol-search');box?.classList.add('hidden');input?.setAttribute('aria-expanded','false');}
  });
  document.addEventListener('change',event=>{if(event.target?.id==='detail-symbol')updateDetailCompanyName();});
  let historyPage=1, historySearch="", historyTotal=0, historyTimer=null,historyRange='30s';
  function historyDateString(date){return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;}
  function latestStoredDate(){return overviewDataStore.bounds?.latest_date||overviewDataStore.realtime.status?.latest_historical_date||historyDateString(new Date());}
  function earliestStoredDate(){return overviewDataStore.bounds?.earliest_date||'';}
  function normalizeOverviewPreset(range){return ({'1m':'30s','3m':'30s','6m':'30s','1y':'30s','3y':'30s','5y':'30s'}[range]||range);}
  function formatDateInput(iso){const match=String(iso||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);return match?`${match[3]}/${match[2]}/${match[1]}`:'';}
  function parseDateInput(value){
    const match=String(value||'').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);if(!match)return {error:'Nhập ngày theo định dạng dd/mm/yyyy.'};
    const day=Number(match[1]),month=Number(match[2]),year=Number(match[3]),date=new Date(Date.UTC(year,month-1,day));
    if(date.getUTCFullYear()!==year||date.getUTCMonth()!==month-1||date.getUTCDate()!==day)return {error:'Ngày không hợp lệ. Kiểm tra lại ngày, tháng và năm.'};
    return {iso:`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`};
  }
  function setOverviewDateInput(selector,iso){const input=document.querySelector(selector);if(!input)return;input.value=formatDateInput(iso);input.dataset.iso=iso||'';}
  function readOverviewDateInput(selector){const input=document.querySelector(selector);if(!input)return '';return input.dataset.iso||parseDateInput(input.value).iso||'';}
  function maskDateInput(input){const digits=input.value.replace(/\D/g,'').slice(0,8);input.value=digits.length<=2?digits:digits.length<=4?`${digits.slice(0,2)}/${digits.slice(2)}`:`${digits.slice(0,2)}/${digits.slice(2,4)}/${digits.slice(4)}`;delete input.dataset.iso;}
  function syncOverviewUrl(){const url=new URL(location.href),f=overviewDataStore.filters;for(const key of ['from','to','preset','symbol','board','window','source'])url.searchParams.delete(key);if(f.dateFrom)url.searchParams.set('from',f.dateFrom);if(f.dateTo)url.searchParams.set('to',f.dateTo);if(f.preset)url.searchParams.set('preset',f.preset);if(f.symbol&&f.symbol!=='__all__')url.searchParams.set('symbol',f.symbol);if(f.board&&f.board!=='ALL')url.searchParams.set('board',f.board);if(f.chartWindow)url.searchParams.set('window',String(f.chartWindow));history.replaceState(null,'',url);}
  function applyRangeToInputs(range,fromSelector,toSelector){
    const startDate=latestStoredDate(),start=new Date(`${startDate}T12:00:00`),sessionCount=({'5s':5,'10s':10,'20s':20,'30s':30})[range],sessions=overviewDataStore.bounds?.recent_sessions||[];let fromValue,endValue=startDate;
    if(range==='latest'){fromValue=sessions[0]||startDate;}
    else if(sessionCount){if(sessions.length>=sessionCount){fromValue=sessions[sessionCount-1];endValue=sessions[0]||startDate;}else{start.setDate(start.getDate()-sessionCount*2);fromValue=historyDateString(start);endValue=startDate;}}
    else if(range==='1m'||range==='3m'||range==='6m'){const months=Number(range[0]),day=start.getDate();start.setDate(1);start.setMonth(start.getMonth()-months);start.setDate(Math.min(day,new Date(start.getFullYear(),start.getMonth()+1,0).getDate()));fromValue=historyDateString(start);}
    else if(range==='1y'||range==='3y'||range==='5y'){start.setFullYear(start.getFullYear()-Number(range[0]));fromValue=historyDateString(start);}
    else fromValue=earliestStoredDate();
    if(earliestStoredDate()&&fromValue&&fromValue<earliestStoredDate())fromValue=earliestStoredDate();
    const from=document.querySelector(fromSelector),to=document.querySelector(toSelector);
    if(fromSelector==='#overview-history-from')setOverviewDateInput(fromSelector,fromValue||endValue);else if(from)from.value=fromValue||endValue;
    if(toSelector==='#overview-history-to')setOverviewDateInput(toSelector,endValue);else if(to)to.value=endValue;
  }
  function overviewDateParams(){const from=readOverviewDateInput('#overview-history-from'),to=readOverviewDateInput('#overview-history-to'),board=document.querySelector('#overview-board')?.value||'ALL';return {from,to,board,query:`${from?'&from_date='+encodeURIComponent(from):''}${to?'&to_date='+encodeURIComponent(to):''}${board!=='ALL'?'&board='+encodeURIComponent(board):''}`};}
  function updateOverviewFilterPresentation(){
    const latest=latestStoredDate(),clock=window.MarketClock?.get?.()||{},label=document.querySelector('#overview-latest-label');
    if(label){const asOf=latest||clock.session_date||'',liveSession=['IN_SESSION','LUNCH_BREAK'].includes(clock.market_state);label.textContent=asOf?`${liveSession?'OHLC gần nhất':'Phiên gần nhất'} (${formatVnDate(asOf).slice(0,5)})`:'Phiên gần nhất';}
    const f=overviewDataStore.filters,chip=document.querySelector('#overview-custom-range-chip'),chipText=chip?.querySelector('span');
    if(chip&&chipText){const active=f.preset==='custom';chip.hidden=!active;if(active)chipText.textContent=`${formatVnDate(f.dateFrom)} – ${formatVnDate(f.dateTo)}`;}
    const rangeLabel=f.preset==='custom'?`${formatVnDate(f.dateFrom)} – ${formatVnDate(f.dateTo)}`:document.querySelector(`[data-overview-range="${f.preset}"]`)?.textContent.trim()||'Phiên gần nhất';
    const boardLabel=f.board&&f.board!=='ALL'?f.board:'Toàn thị trường';
    document.querySelectorAll('[data-overview-window-preset]').forEach(button=>{const selected=Number(button.dataset.overviewWindowPreset)===Number(f.chartWindow||60);button.classList.toggle('active',selected);button.setAttribute('aria-pressed',String(selected));});
    const note=document.querySelector('#overview-filter-note');if(note)note.textContent=`Các biểu đồ snapshot sổ lệnh đang đồng bộ cửa sổ ${Number(f.chartWindow||60)} phút. Các nút phiên bên dưới chỉ lọc OHLC / độ rộng.`;
    document.querySelectorAll('[data-filter-scope]').forEach(node=>{const localWindow=Number(f.chartWindow||60),key=node.dataset.filterScope;node.textContent=key==='ohlc'?`${boardLabel} · ${rangeLabel}`:`${localWindow} phút · ${chartHistoryMode[key]?'khoảng đã chọn':'phiên gần nhất'}`;});
    document.querySelectorAll('[data-overview-window]').forEach(select=>{select.value=String(f.chartWindow||60);});
  }
  function setOverviewRange(range){range=normalizeOverviewPreset(range);overviewDataStore.filters.preset=range;applyRangeToInputs(range,'#overview-history-from','#overview-history-to');applyRangeToInputs(range,'#history-from-date','#history-to-date');historyRange=range;const f=overviewDataStore.filters;f.dateFrom=readOverviewDateInput('#overview-history-from');f.dateTo=readOverviewDateInput('#overview-history-to');if(range==='latest')turnoverSignature='';document.querySelectorAll('[data-overview-range]').forEach(button=>button.classList.toggle('active',button.dataset.overviewRange===range));document.querySelectorAll('[data-history-range]').forEach(button=>button.classList.toggle('active',button.dataset.historyRange===range));syncOverviewUrl();updateOverviewFilterPresentation();}
  async function loadOverviewDateBounds(){
    const now=Date.now();if(overviewDataStore.bounds&&now-overviewDataStore.boundsFetchedAt<60000&&overviewDataStore.bounds.recent_sessions?.length)return overviewDataStore.bounds;
    if(overviewDataStore.boundsPromise)return overviewDataStore.boundsPromise;
    overviewDataStore.boundsPromise=(async()=>{
      let bounds=overviewDataStore.bounds||{};
      try{bounds={...bounds,...await call('/api/market-history-range',{noStore:true})};}catch{}
      // The range endpoint already returns every trading session available in SSI storage.
      // Do not serially query five price histories when fewer than 30 sessions exist.
      overviewDataStore.bounds=bounds;overviewDataStore.boundsFetchedAt=Date.now();updateOverviewFilterPresentation();return bounds;
    })().finally(()=>{overviewDataStore.boundsPromise=null;});
    return overviewDataStore.boundsPromise;
  }
  window.invalidateOverviewDateBounds=()=>{overviewDataStore.boundsFetchedAt=0;};
  function setDetailRange(range){applyRangeToInputs(range,'#detail-history-from','#detail-history-to');document.querySelectorAll('[data-detail-range]').forEach(button=>button.classList.toggle('active',button.dataset.detailRange===range));}
  function setHistoryRange(range){
    historyRange=range;applyRangeToInputs(range,'#history-from-date','#history-to-date');
    document.querySelectorAll('[data-history-range]').forEach(button=>button.classList.toggle('active',button.dataset.historyRange===range));
  }
  async function historicalPriceChart(chosen, limit) {
    const summary=document.querySelector('#historical-price-summary');if(!summary)return;
    try {
      const searchTerm=historySearch.trim(),exactSearchSymbol=searchTerm?state.symbols.find(item=>item.toUpperCase()===searchTerm.toUpperCase()):null;
      // This panel now owns its search field. A stale/hidden dashboard symbol
      // must not accidentally switch an empty search into single-symbol mode.
      if(exactSearchSymbol){
        const symbol=exactSearchSymbol,params=new URLSearchParams({limit:String(limit),symbol}),range=overviewDateParams();if(range.from)params.set('from_date',range.from);if(range.to)params.set('to_date',range.to);
        const data=await call(`/api/price-history?${params}`),rows=(data.series_by_symbol||{})[symbol]||[];
        summary.innerHTML=rows.length?`<div class="historical-price-table"><b>Mã</b><b>Ngày</b><b>Giá đóng cửa</b><b>Khối lượng</b>${rows.map(r=>`<span>${esc(symbol)}</span><span>${esc(formatVnDate(r.trading_date))}</span><strong>${num(r.close_price,0)} đ</strong><span>${num(r.volume,0)}</span>`).join('')}</div>`:`<div class="empty-state">Chưa có OHLC ngày đã lưu cho ${esc(symbol)}. Xóa nội dung tìm kiếm để xem danh sách mã và phiên SSI hiện có.</div>`;
      }else{
        const data=await call(`/api/price-history?page=${historyPage}&page_size=50&search=${encodeURIComponent(historySearch)}`);historyTotal=data.total||0;
        const rows=data.rows||[];summary.innerHTML=rows.length?`<div class="historical-price-table"><b>Mã</b><b>Doanh nghiệp / sàn</b><b>Ngày · giá đóng cửa</b><b>Khối lượng</b>${rows.map(r=>`<span><button type="button" class="history-symbol-link" data-history-symbol="${esc(r.symbol)}">${esc(r.symbol)}</button></span><span>${esc(r.name_vi||'—')} · ${esc(r.board||'—')}</span><strong>${r.close_price==null?'<i class="history-missing">SSI không trả OHLC lịch sử</i>':`${esc(formatVnDate(r.trading_date))} · ${num(r.close_price,0)} đ`}${r.fetched_at?`<small class="history-updated-at">SSI ghi ${esc(String(r.fetched_at).replace('T',' ').slice(0,16))}</small>`:''}</strong><span>${r.volume==null?'—':num(r.volume,0)}</span>`).join('')}</div>`:'<div class="empty-state">Không có mã phù hợp trong catalog SSI.</div>';
        const pages=Math.max(1,Math.ceil(historyTotal/50));const status=document.querySelector('#history-page-status');if(status)status.textContent=`Trang ${historyPage} / ${pages} · ${num(historyTotal,0)} mã cổ phiếu`;
        const prev=document.querySelector('#history-prev'),next=document.querySelector('#history-next');if(prev)prev.disabled=historyPage<=1;if(next)next.disabled=historyPage>=pages;
        const st=await call('/api/status');const prog=document.querySelector('#history-progress'),sync=data.history_sync;if(prog){if(sync){const updated=sync.updated_at?` · kiểm tra ${String(sync.updated_at).replace('T',' ').slice(0,16)}`:'';prog.textContent=`OHLC phiên ${sync.session_date?formatVnDate(sync.session_date):'gần nhất'}: ${num(sync.present,0)}/${num(sync.expected,0)} mã · còn ${num(sync.missing,0)}${sync.status==='syncing'?' · đang đồng bộ':''}${updated}`;}else{prog.textContent=`SSI catalog: ${num(st.universe_symbols||historyTotal,0)} mã · OHLC đã đồng bộ: ${num(st.historical_symbols_processed||0,0)} / ${num(st.historical_symbols_total||historyTotal,0)} mã`;}}const context=document.querySelector('#overview-data-context');if(context){if(st.last_message_at){context.innerHTML=`<b>Đã có quote SSI.</b> Đang hiển thị ${num(st.rows_valid||0,0)} snapshot hợp lệ; biểu đồ thanh khoản sẽ có dữ liệu sau khi collector nhận và lưu báo giá.`;}else{const wsState=st.connection_status==='connected'?'đã kết nối':'chưa kết nối';const subState=st.subscription_status==='confirmed'?`Đăng ký quote đã xác nhận cho ${(st.subscribed_boards||[]).join(', ')}.`:`Đăng ký quote: ${st.subscription_status||'đang kiểm tra'}.`;const marketState=st.market_session_expected?'Đang trong giờ giao dịch nhưng chưa nhận quote; nếu kéo dài, hãy kiểm tra quyền streaming.':'Hiện ngoài giờ giao dịch nên chưa có snapshot sổ lệnh mới.';context.innerHTML=`<b>Đã tải ${num(st.universe_symbols||historyTotal,0)} mã và OHLC lịch sử từ SSI.</b> WebSocket ${wsState}. ${subState} ${marketState} Spread/depth cần giá bid/ask và khối lượng quote; không thể tính từ nến OHLC.`;}}
      }
      const note=document.querySelector('#historical-price-note');if(note)note.textContent=`Nguồn SSI Market Data API · OHLC ngày (1d). Bảng dưới đây là giá đóng cửa và khối lượng lịch sử; không phải báo giá realtime hay dữ liệu sổ lệnh. Phiên mới nhất có thể chưa đủ độ phủ; xem số mã còn thiếu ở trên. Khớp lệnh từng giao dịch chỉ được lưu từ TradeMessage streaming; SSI không cung cấp API REST để tải lại time-and-sales lịch sử.`;
    }catch(error){summary.innerHTML='<div class="empty-state">Không tải được danh mục / giá SSI: '+esc(error.message)+'</div>';}
  }

  function overviewCard(id,title,value,detail){const node=document.querySelector('#'+id);if(!node)return;const card=node.closest('.kpi-card');if(card){const label=card.querySelector('span'),small=card.querySelector('small');if(label)label.textContent=title;if(small)small.textContent=detail;}node.textContent=value;}
  function syncOverviewHistoricalDate(status,bounds){
    const latest=status?.latest_historical_date||bounds?.latest_date;
    if(!latest)return;
    const notice=document.querySelector('#notice-text');
    if(!notice)return;
    const latestLabel=formatVnDate(latest);
    notice.textContent=notice.textContent
      .replace(/OHLC gần nhất chưa có dữ liệu/g,`OHLC gần nhất ${latestLabel}`)
      .replace(/OHLC gần nhất [^·]+(?= ·)/,`OHLC gần nhất ${latestLabel}`);
  }
  function renderOverviewLiquidityKpis(data,chosen,windowMinutes,status){
    const groups=data?.series_by_symbol||{},symbols=chosen&&chosen!=='__all__'?[chosen]:Object.keys(groups),rows=symbols.flatMap(symbol=>groups[symbol]||[]),valid=rows.filter(row=>row.validation_status==='valid');
    const median=values=>{const sorted=values.filter(value=>value!=null&&Number.isFinite(Number(value))).map(Number).sort((a,b)=>a-b);return sorted.length?(sorted[(sorted.length-1)>>1]+sorted[sorted.length>>1])/2:null;};
    const validCount=data?.summary_only?Number(data.valid_observation_count||0):valid.length,totalCount=data?.summary_only?Number(data.observation_count||0):rows.length;
    const spread=data?.summary_only?data.median_spread_bps:median(valid.map(row=>row.spread_bps)),ticks=data?.summary_only?data.median_spread_ticks:median(valid.map(row=>row.spread_ticks)),depth=data?.summary_only?data.median_total_depth_value:median(valid.map(row=>row.total_depth_value)),asOf=status?.last_persisted_at||status?.last_data_at;
    overviewCard('kpi-symbols','Mã có snapshot hợp lệ',num(validCount,0),asOf?`Snapshot lưu gần nhất ${String(asOf).replace('T',' ').slice(0,19)}`:'Chưa có mốc snapshot đã lưu');
    overviewCard('kpi-spread','Spread trung vị',spread==null?'—':`${num(spread,2)} bps · ${num(ticks,1)} ticks`,'Quote hợp lệ mới nhất/mã · ticks phản ánh bước giá');
    overviewCard('kpi-depth','Độ sâu top 3 trung vị',num(depth,0),'Giá trị ba mức bid/ask · quote hợp lệ');
    overviewCard('kpi-valid','Chất lượng dữ liệu',totalCount?`${num(validCount/totalCount*100,1)}%`:'—',`${num(validCount,0)} / ${num(totalCount,0)} mã · cửa sổ ${windowMinutes} phút`);
  }
  function latestCompletedOverviewDate(status=overviewDataStore.status,bounds=overviewDataStore.bounds){const current=String(status?.session_date||status?.meta?.session_date||'').replaceAll('/','-').slice(0,10),active=['IN_SESSION','LUNCH_BREAK','PRE_OPEN','OPENING_AUCTION','CLOSING_AUCTION'].includes(status?.market_state||status?.meta?.state),dates=[status?.latest_historical_date,bounds?.latest_date,...(bounds?.recent_sessions||[])].map(value=>String(value||'').replaceAll('/','-').slice(0,10)).filter(value=>/^\d{4}-\d{2}-\d{2}$/.test(value)).sort().reverse();return dates.find(value=>!active||!current||value<current)||dates.find(value=>!current||value<=current)||null;}
  function completedSessionQuery(date){return date?`&from_date=${encodeURIComponent(date)}&to_date=${encodeURIComponent(date)}`:'';}
  function overviewChartHeading(nodeId,title,description){const node=document.querySelector('#'+nodeId),panel=node?.closest('.panel');if(!panel)return;const h=panel.querySelector('.panel-heading h2'),p=panel.querySelector('.panel-heading p');if(h)h.textContent=title;if(p)p.textContent=description;}
  function syncChartHistoryButtons(){document.querySelectorAll('[data-overview-history]').forEach(button=>{const history=!!chartHistoryMode[button.dataset.overviewHistory];button.textContent=history?'Về phiên gần nhất':'Xem lịch sử';button.setAttribute('aria-pressed',String(history));button.title=history?'Quay lại phiên gần nhất':'Hiển thị các phiên trong khoảng ngày đã chọn';});}
  function renderSpreadProfileView(data,history,range,symbol){
    const sessionCount=Number(data.sessions_count||new Set((data.profile||[]).map(row=>String(row.minute||'').slice(0,10))).size);
    const description=history
      ?`Lịch sử bar 1 phút · ${num(sessionCount,0)} phiên · ${range.from||'đầu dữ liệu'} đến ${range.to||'mới nhất'}`
      :`Phiên gần nhất · bar 1 phút đã hoàn tất${data.session_date?` đến ${formatVnDate(data.session_date)}`:''}`;
    overviewChartHeading('intraday-profile','Diễn biến spread trong phiên',description);
    intradayChart(data,state.status);
    if(history&&sessionCount<2){
      const note=document.querySelector('#intraday-profile-note');
      if(note)note.textContent=`Khoảng ngày đã chọn chỉ có dữ liệu bar của ${num(sessionCount,0)} phiên. ${data.note||''}`;
    }
  }
  async function loadSpreadProfileView(){
    const node=document.querySelector('#intraday-profile');
    if(!node)return;
    const requestId=++spreadProfileRequestId,history=chartHistoryMode.spread,range=overviewDateParams(),symbol=document.querySelector('#overview-symbol')?.value||'__all__',windowMinutes=Number(overviewDataStore.filters.chartWindow||60);
    const query=history?range.query:'',symbolQuery=symbol!=='__all__'?'&symbol='+encodeURIComponent(symbol):'';
    const key=`${history?'history':'latest'}|${range.from||''}|${range.to||''}|${symbol}`;
    const cached=spreadProfileCache.get(key),status=state.status||{};
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
    const stableHistory=history&&range.to&&range.to<today;
    const ttl=stableHistory||(!status.market_session_expected&&status.market_state==='CLOSED')?300000:15000;
    if(cached){renderSpreadProfileView(cached.data,history,range,symbol);if(Date.now()-cached.at<ttl)return;}
    else{overviewChartHeading('intraday-profile','Diễn biến spread trong phiên',history?`Đang tải lịch sử ${range.from||'đầu dữ liệu'} – ${range.to||'mới nhất'}…`:'Đang tải bar hoàn tất của phiên gần nhất…');node.innerHTML='<div class="widget-skeleton" aria-label="Đang tải dữ liệu biểu đồ"></div>';}
    try{
      const data=await call(`/api/intraday-profile?window_minutes=${windowMinutes}${query}${symbolQuery}`);
      if(requestId!==spreadProfileRequestId||history!==chartHistoryMode.spread)return;
      spreadProfileCache.set(key,{data,at:Date.now()});while(spreadProfileCache.size>4)spreadProfileCache.delete(spreadProfileCache.keys().next().value);
      renderSpreadProfileView(data,history,range,symbol);
    }catch(error){
      if(requestId!==spreadProfileRequestId)return;
      if(cached){renderSpreadProfileView(cached.data,history,range,symbol);return;}
      overviewChartHeading('intraday-profile','Diễn biến spread trong phiên',history?`Không tải được lịch sử ${range.from||''} – ${range.to||''}`:'Không tải được phiên gần nhất');
      node.innerHTML='<div class="empty-state research-retry"><span>Không tải được biểu đồ spread. Dữ liệu đã lưu không bị thay đổi.</span><button type="button" class="button button-secondary" data-retry-spread>Thử lại</button></div>';
    }
  }

  let overviewRankingCache=null,overviewRankingInFlight=null;
  let rankingPopoverButton=null,rankingPopoverPinned=false,rankingPopoverTimer=null;
  function showRankingPopover(button,pin=false){
    if(!button)return;
    clearTimeout(rankingPopoverTimer);
    let tip=document.querySelector('#overview-ranking-tooltip');
    if(!tip){tip=document.createElement('div');tip.id='overview-ranking-tooltip';tip.className='liquidity-map-tooltip';tip.setAttribute('role','status');tip.setAttribute('aria-live','polite');document.body.appendChild(tip);}
    const symbol=button.dataset.symbol||'—',rank=button.dataset.rank||'—',total=button.dataset.total||'—';
    tip.innerHTML=`<strong>${esc(symbol)} · ${esc(button.dataset.board||'—')}</strong><div>Hạng ${esc(rank)} trong ${esc(total)} mã đủ điều kiện</div><div>Spread trung vị: ${num(button.dataset.bps,2)} bps · ${num(button.dataset.ticks,2)} bước giá</div><div>Độ sâu top 3 trung vị: ${num(button.dataset.depth,0)} đồng</div><div>${num(button.dataset.bars,0)} bar hợp lệ trong ${num(button.dataset.window,0)} phút · ${num(button.dataset.snapshots,0)} snapshot</div>`;
    tip.classList.add('visible');
    const rect=button.getBoundingClientRect(),tipRect=tip.getBoundingClientRect(),pad=10;
    const left=Math.max(8,Math.min(rect.left,window.innerWidth-tipRect.width-8));
    const top=rect.bottom+pad+tipRect.height<=window.innerHeight?rect.bottom+pad:Math.max(8,rect.top-pad-tipRect.height);
    tip.style.left=`${left}px`;tip.style.top=`${top}px`;
    button.setAttribute('aria-expanded','true');rankingPopoverButton=button;rankingPopoverPinned=pin;
  }
  function hideRankingPopover(){
    clearTimeout(rankingPopoverTimer);
    document.querySelector('#overview-ranking-tooltip')?.classList.remove('visible');
    rankingPopoverButton?.setAttribute('aria-expanded','false');
    rankingPopoverButton=null;rankingPopoverPinned=false;
  }
  async function loadOverviewRanking(windowMinutes,status,force=false){
    const panel=document.querySelector('#overview-ranking');if(!panel)return;
    const key=String(windowMinutes),now=Date.now();
    if(!force&&overviewRankingCache?.key===key&&now-overviewRankingCache.at<30000){renderOverviewSpreadRanking(overviewRankingCache.data,windowMinutes,status);return;}
    if(overviewRankingInFlight?.key===key)return overviewRankingInFlight.promise;
    if(panel.querySelector('.ranking-board'))panel.dataset.rankingRefreshing='1';
    else panel.innerHTML='<div class="ranking-empty">Đang tải xếp hạng SSI…</div>';
    const promise=(async()=>{
      try{
        const response=await fetch(`/api/rankings?window_minutes=${encodeURIComponent(key)}&limit=5`,{headers:{Accept:'application/json'},cache:'no-store'});
        if(!response.ok){let message=`HTTP ${response.status}`;try{message=(await response.json()).detail||message;}catch{}throw new Error(message);}
        const data=await response.json();
        if(!Array.isArray(data.lowest_spread))throw new Error('API không trả danh sách lowest_spread hợp lệ.');
        overviewRankingCache={key,data,at:Date.now()};renderOverviewSpreadRanking(data,windowMinutes,status);
      }catch(error){
        if(panel.querySelector('.ranking-board')){panel.dataset.rankingRefreshing='0';return;}
        panel.innerHTML=`<div class="ranking-empty">Không tải được xếp hạng SSI: ${esc(error?.message||'lỗi kết nối')} <button type="button" class="button button-secondary" data-retry-ranking>Thử lại</button></div>`;
      }finally{panel.dataset.rankingRefreshing='0';if(overviewRankingInFlight?.promise===promise)overviewRankingInFlight=null;}
    })();
    overviewRankingInFlight={key,promise};return promise;
  }

  function renderOverviewSpreadRanking(ranking,windowMinutes,status){
    const panel=document.querySelector('#overview-ranking'),items=ranking.lowest_spread||[],eligible=Number(ranking.eligible_symbols||items.length),isLive=status?.market_state==='IN_SESSION',refresh=Number(status?.refresh_seconds||5),rankSessionDate=ranking.window_start?.slice(0,10);
    overviewChartHeading('overview-ranking','Top mã có chênh lệch mua – bán thấp',isLive?`Trong phiên · tự xếp lại khi SSI có dữ liệu mới (khoảng ${refresh} giây) · cửa sổ ${windowMinutes} phút`:`Ngoài phiên · hạng từ bar SSI phiên ${rankSessionDate?formatVnDate(rankSessionDate):'gần nhất'} đã lưu · cửa sổ ${windowMinutes} phút`);
    if(!panel)return;
    if(!items.length){hideRankingPopover();panel.innerHTML=`<div class="ranking-empty">Chưa có mã đủ điều kiện xếp hạng trong ${windowMinutes} phút. Cần tối thiểu ${num(ranking.minimum_eligible_samples,0)} bar phút hợp lệ cho mỗi mã.</div>`;return;}
    const comparisonDate=ranking.comparison_session_date?formatVnDate(ranking.comparison_session_date):null;
    const tableRows=items.slice(0,5).map((r,index)=>{
      const rank=index+1,previous=r.previous_rank==null?null:Number(r.previous_rank),delta=r.rank_change==null?null:Number(r.rank_change);
      const move=delta==null?`<span class="rank-change new" title="Không có thứ hạng đủ điều kiện để đối chiếu ở phiên trước">Chưa có hạng trước</span>`:delta>0?`<span class="rank-change up" title="Tăng ${delta} bậc so với cùng khung giờ phiên ${esc(comparisonDate||'trước')}">↑ ${delta} hạng</span>`:delta<0?`<span class="rank-change down" title="Giảm ${Math.abs(delta)} bậc so với cùng khung giờ phiên ${esc(comparisonDate||'trước')}">↓ ${Math.abs(delta)} hạng</span>`:'<span class="rank-change same" title="Thứ hạng không đổi so với cùng khung giờ phiên trước">0 hạng</span>';
      const bars=Number(r.sample_count??r.bar_count??0),snapshots=Number(r.snapshot_count??0);
      return `<tr class="ranking-row${delta>0?' moved-up':delta<0?' moved-down':''}"><td><span class="rank-number">${rank}</span>${move}</td><td><button type="button" class="rank-symbol" aria-controls="overview-ranking-tooltip" aria-expanded="false" aria-label="Xem phân tích ${esc(r.symbol)}" data-symbol="${esc(r.symbol)}" data-board="${esc(r.board||'—')}" data-rank="${rank}" data-total="${eligible}" data-ticks="${num(r.median_spread_ticks,2)}" data-bps="${num(r.median_spread_bps,2)}" data-depth="${num(r.median_total_depth_value,0)}" data-bars="${num(bars,0)}" data-snapshots="${num(snapshots,0)}" data-window="${windowMinutes}">${esc(r.symbol)}</button><small class="rank-exchange">${esc(r.board||'—')}</small><button type="button" class="quick-watch-button" data-quick-watch-symbol="${esc(r.symbol)}">＋ Danh mục</button></td></tr>`;
    }).join('');
    hideRankingPopover();
    const comparisonAvailable=Number(ranking.comparison_eligible_symbols||0)>0;
    const basis=comparisonDate?(comparisonAvailable?`So với phiên ${comparisonDate}, cùng khung giờ`:`Phiên liền trước ${comparisonDate} chưa có bar SSI đủ điều kiện để đối chiếu`):(ranking.rank_change_basis||'Chưa có dữ liệu lịch sử để so sánh');
    panel.innerHTML=`<div class="ranking-board"><div class="ranking-board-meta"><span class="ranking-live-dot${isLive?' live':''}"></span><b>${num(eligible,0)} mã đủ điều kiện</b><span>${isLive?'Thứ hạng cập nhật theo SSI':'Thứ hạng từ bar SSI đã lưu'} · ${esc(basis)}</span></div><div class="ranking-table-scroll"><table class="ranking-table ranking-preview-table"><thead><tr><th>HẠNG · THAY ĐỔI</th><th>MÃ / SÀN</th></tr></thead><tbody>${tableRows}</tbody></table></div><div class="ranking-board-note">↑ tăng hạng · ↓ giảm hạng · 0 hạng không đổi. So sánh thứ hạng hiện tại với cùng khung giờ của phiên SSI trước đó; thiếu dữ liệu thì không suy đoán.</div></div>`;
    const tipButtons=panel.querySelectorAll('.rank-symbol');tipButtons.forEach(button=>{button.addEventListener('pointerenter',()=>{if(!(rankingPopoverButton===button&&rankingPopoverPinned))showRankingPopover(button);});button.addEventListener('pointerleave',()=>{if(!rankingPopoverPinned)rankingPopoverTimer=setTimeout(hideRankingPopover,140);});button.addEventListener('focus',()=>{if(!(rankingPopoverButton===button&&rankingPopoverPinned))showRankingPopover(button);});button.addEventListener('blur',()=>{if(!rankingPopoverPinned)rankingPopoverTimer=setTimeout(hideRankingPopover,140);});});
  }
  function restoreLiquidityOverviewHeadings(){
    overviewChartHeading('spread-chart','Diễn biến chênh lệch giá mua – bán (spread)','Chênh lệch theo báo giá trong các ảnh chụp dữ liệu nhận được');
    overviewChartHeading('depth-chart','Độ sâu hai phía sổ lệnh','Mua phía trên trục 0 · bán phía dưới · trung vị nhóm đủ dữ liệu');
    overviewChartHeading('imbalance-chart','Cân bằng khối lượng mua / bán (bid / ask)','Mất cân bằng khối lượng chờ (queue imbalance) từ −1 đến +1');
    overviewChartHeading('overview-ranking','Xếp hạng chênh lệch giá (spread)','Trung vị trong cửa sổ đang chọn');
  }
  function renderMarketTurnoverChart(){
    const host=document.querySelector('#market-turnover-chart'),data=turnoverPayload;if(!host||!data)return;
    const rows=sampleChartRows((data.rows||[]).filter(r=>r.value!=null),500,r=>r.value),rect=host.getBoundingClientRect(),w=Math.max(300,Math.floor(rect.width)),h=Math.max(260,Math.floor(rect.height||320));
    if(!rows.length){host.style.height='128px';host.style.minHeight='120px';host.innerHTML='<div class="empty-state">'+esc(data.pending_ohlc_missing?data.note:'SSI chưa có dữ liệu OHLC trong khoảng thời gian đã chọn.')+'</div>';turnoverSignature='';return;}
    host.style.height='330px';host.style.minHeight='300px';
    const signature=JSON.stringify([turnoverMetric,w,h,rows.map(r=>[r.trading_date,r.value,r.ma20,r.is_spike,r.is_incomplete,r.is_partial_coverage,r.coverage_present,r.coverage_expected])]);if(signature===turnoverSignature)return;turnoverSignature=signature;
    const pad={l:58,r:18,t:18,b:49},pw=w-pad.l-pad.r,ph=h-pad.t-pad.b,maximum=Math.max(...rows.map(r=>Number(r.value)||0),...rows.map(r=>Number(r.ma20)||0),0),step=maximum<=0?1:Math.pow(10,Math.floor(Math.log10(maximum))),rough=maximum/5,scale=[1,2,2.5,5,10].find(x=>x*step>=rough)||10,maxY=Math.ceil(maximum/(step*scale))*step*scale||1;
    const y=v=>pad.t+ph-(Number(v||0)/maxY)*ph,slot=pw/rows.length,bw=Math.min(18,Math.max(2,slot*.68)),x=i=>pad.l+(i+.5)*slot;
    const grid=Array.from({length:6},(_,i)=>{const v=maxY*i/5,yy=y(v);return `<line x1="${pad.l}" x2="${w-pad.r}" y1="${yy}" y2="${yy}" class="turnover-grid"/><text x="${pad.l-8}" y="${yy+4}" text-anchor="end">${num(v,1)}</text>`}).join('');
    const bars=rows.map((r,i)=>{const yy=y(r.value),xx=x(i)-bw/2,fill=r.is_spike?'#087d4b':'#559d79',latest=i===rows.length-1,stroke=(latest||r.is_incomplete||r.is_partial_coverage)?'stroke="#153d2a" stroke-width="2"':'',dashed=(r.is_incomplete||r.is_partial_coverage)?'stroke-dasharray="4 3"':'';return `<rect class="turnover-bar" data-index="${i}" x="${xx}" y="${yy}" width="${bw}" height="${Math.max(1,pad.t+ph-yy)}" rx="3" fill="${fill}" ${stroke} ${dashed}><title>${esc(formatVnDate(r.trading_date))} · ${num(r.value,3)} ${esc(data.unit)}</title></rect>`}).join('');
    const line=rows.map((r,i)=>r.ma20==null?null:[x(i),y(r.ma20)]).filter(Boolean);const paths=[];let segment=[];for(let i=0;i<rows.length;i++){if(rows[i].ma20==null){if(segment.length)paths.push(segment);segment=[];}else segment.push([x(i),y(rows[i].ma20)]);}if(segment.length)paths.push(segment);
    const ma=paths.map(points=>`<path d="${points.map((p,i)=>`${i?'L':'M'}${p[0]},${p[1]}`).join(' ')}" class="turnover-ma"/>`).join('');
    const dateLabel=value=>formatVnDate(value);
    const labelCount=Math.max(2,Math.min(8,Math.floor(pw/46),rows.length)),labelIndexes=new Set(Array.from({length:labelCount},(_,i)=>Math.round(i*(rows.length-1)/(labelCount-1)))),labels=rows.map((r,i)=>labelIndexes.has(i)?`<text x="${x(i)}" y="${h-20}" text-anchor="middle">${esc(dateLabel(r.trading_date))}</text>`:'').join('');
    host.innerHTML=`<svg class="turnover-svg" width="${w}" height="${h}" role="img" aria-label="${turnoverMetric==='value'?'Giá trị khớp, nghìn tỷ đồng':'Khối lượng khớp, triệu cổ phiếu'} theo phiên"><text x="${pad.l}" y="13" class="turnover-axis-title">${turnoverMetric==='value'?'Giá trị khớp · nghìn tỷ đồng':'Khối lượng khớp · triệu cổ phiếu'}</text>${grid}<line x1="${pad.l}" x2="${w-pad.r}" y1="${pad.t+ph}" y2="${pad.t+ph}" class="turnover-baseline"/>${bars}${ma}${labels}<text x="${pad.l+pw/2}" y="${h-2}" text-anchor="middle">Phiên giao dịch · ngày/tháng</text></svg>`;
    let tip=document.querySelector('#turnover-tooltip');if(!tip){tip=document.createElement('div');tip.id='turnover-tooltip';tip.className='turnover-tooltip';tip.hidden=true;document.body.appendChild(tip);}
    host.querySelectorAll('.turnover-bar').forEach(bar=>{const show=e=>{const r=rows[Number(bar.dataset.index)],tip=document.querySelector('#turnover-tooltip');if(!r||!tip)return;const weekday=new Date(String(r.trading_date).replaceAll('/','-')+'T12:00:00+07:00').toLocaleDateString('vi-VN',{weekday:'long'});tip.innerHTML=`<b>${weekday}, ${esc(formatVnDate(r.trading_date))}</b><br>${turnoverMetric==='value'?'Giá trị khớp':'Khối lượng'}: <strong>${num(r.value,3)} ${esc(data.unit)}</strong><br>So với trung bình 20 phiên: ${r.ratio_to_ma20_pct==null?'Chưa đủ 20 phiên':num(r.ratio_to_ma20_pct,1)+'%'}<br>Mã tăng / giảm: ${num(r.advancing,0)} / ${num(r.declining,0)}${r.is_incomplete?'<br>Phiên đang diễn ra':r.is_partial_coverage?`<br>Độ phủ OHLC SSI: ${num(r.coverage_present,0)}/${num(r.coverage_expected,0)} mã; phiên tính từ dữ liệu sẵn có`:''}`;tip.hidden=false;const left=Math.min(e.clientX+14,window.innerWidth-tip.offsetWidth-12),top=Math.max(70,Math.min(e.clientY+14,window.innerHeight-tip.offsetHeight-12));tip.style.left=left+'px';tip.style.top=top+'px';};bar.addEventListener('pointermove',show);bar.addEventListener('pointerdown',show);bar.addEventListener('pointerleave',()=>{const tip=document.querySelector('#turnover-tooltip');if(tip)tip.hidden=true;});});
    if(!turnoverResizeObserver&&window.ResizeObserver){turnoverResizeObserver=new ResizeObserver(()=>{turnoverSignature='';renderMarketTurnoverChart();});turnoverResizeObserver.observe(host);}
  }

  async function loadMarketTurnover(){
    const host=document.querySelector('#market-turnover-chart');if(!host)return;
    const selectedHistory=overviewDataStore.filters.preset!=='latest';
    const priorTip=document.querySelector('#turnover-tooltip');if(priorTip)priorTip.hidden=true;
    try{const range=overviewDateParams();let query=selectedHistory?range.query:'';if(!selectedHistory){const bounds=await loadOverviewDateBounds(),sessions=(bounds.recent_sessions||[]).map(value=>String(value).slice(0,10));if(sessions.length){const params=new URLSearchParams({from_date:sessions[Math.min(29,sessions.length-1)],to_date:sessions[0]});if(range.board!=='ALL')params.set('board',range.board);query='&'+params.toString();}}turnoverPayload=await call(`/api/market-turnover?limit=500&metric=${turnoverMetric}${query}`);const k=turnoverPayload.kpis||{},unit=turnoverPayload.unit;
      document.querySelectorAll('[data-turnover-metric]').forEach(b=>{const selected=b.dataset.turnoverMetric===turnoverMetric;b.classList.toggle('active',selected);b.setAttribute('aria-pressed',String(selected));});
      const rawSeriesDate=turnoverPayload.series_latest_date||k.latest_date||'';const seriesDate=rawSeriesDate?formatVnDate(rawSeriesDate):'—';
      const cards=document.querySelector('#market-turnover-kpis');if(cards)cards.innerHTML=`<article><span>Phiên OHLC trong biểu đồ gần nhất · ${esc(seriesDate)}</span><strong>${num(k.latest_value,2)} ${esc(unit)}</strong><small>Tổng hợp dữ liệu ${esc(turnoverPayload.source||'SSI')}</small></article><article><span>Bằng bao nhiêu % trung bình 20 phiên</span><strong>${k.ratio_to_average20_pct==null?'Chưa đủ dữ liệu':num(k.ratio_to_average20_pct,0)+'%'}</strong><small>100% = bằng trung bình · ${k.average20==null?'—':num(k.average20,2)+' '+esc(unit)}</small></article><article><span>Vị trí trong ${num(k.sessions_in_window,0)} phiên</span><strong>${k.higher_than_pct==null?'—':'Cao hơn '+num(k.higher_than_pct,0)+'%'}</strong><small>Số phiên có giá trị thấp hơn</small></article>`;
      const note=document.querySelector('#market-turnover-note');if(note){const asOf=turnoverPayload.as_of?fmtDateTime(turnoverPayload.as_of):'chưa rõ thời điểm',spike=turnoverPayload.latest,thresholdNote=spike?.spike_suppressed_reason?` ${spike.spike_suppressed_reason}`:spike&&spike.spike_threshold==null?` Chưa gắn nhãn phiên đột biến: cần ${num(spike.spike_baseline_required||20,0)} phiên trước có dữ liệu; hiện có ${num(spike.spike_baseline_sessions||0,0)}.`:" Ngưỡng đột biến là P95 của 20 phiên trước; không dùng phiên đang xét để tự nâng ngưỡng.";note.textContent=`Nguồn OHLC SSI · dữ liệu mới nhất được lưu ${asOf}. Biểu đồ tổng hợp đến phiên ${seriesDate}; phiên thiếu độ phủ vẫn dùng bản ghi SSI thực có và được đánh dấu riêng. ${turnoverPayload.note||''}${thresholdNote}`;}
      renderMarketTurnoverChart();
    }catch{if(turnoverPayload?.rows?.length){const note=document.querySelector('#market-turnover-note');if(note)note.textContent='Chưa làm mới được OHLC SSI; biểu đồ vẫn giữ nguyên dữ liệu lịch sử đã tải.';host.dataset.widgetState='stale';host.setAttribute('aria-description','Đang hiển thị OHLC SSI đã tải gần nhất; lượt làm mới mới nhất chưa thành công.');}else{host.style.height='128px';host.style.minHeight='120px';host.innerHTML='<div class="empty-state research-retry"><span>Chưa tải được dữ liệu OHLC SSI trong khoảng đã chọn.</span><button id="retry-market-turnover" type="button" class="button button-secondary">Thử lại</button></div>';const note=document.querySelector('#market-turnover-note');if(note)note.textContent='Khối dữ liệu giá theo ngày tải độc lập; các biểu đồ thanh khoản khác vẫn hoạt động.';}}
  }

  async function showHistoricalInOverview(chosen,status){
    const all=chosen==='__all__';
    if(all){
      const range=overviewDateParams(),d=await call(`/api/market-breadth?limit=500${range.query}`),rawRows=d.rows||[],rawLatest=d.rows?.[d.rows.length-1];
      const singleSessionDate=range.from&&range.to&&range.from===range.to?range.from:rawRows.length===1?String(rawRows[0].trading_date||'').replaceAll('/','-'):null;
      let intradayBreadthRows=[];
      if(singleSessionDate){try{const boardQuery=range.board!=='ALL'?`&board=${encodeURIComponent(range.board)}`:'';const intraday=await call(`/api/market-breadth-intraday?session_date=${encodeURIComponent(singleSessionDate)}${boardQuery}`);intradayBreadthRows=intraday.rows||[];}catch{}}
      const expectedDate=String(status.session_date||'').replaceAll('-','/'),actualDate=String(rawLatest?.trading_date||'').replaceAll('-','/');
      const syncState=status.meta?.session_sync?.status;
      const pendingSync=!!expectedDate&&(expectedDate!==actualDate||['not_started','closed_ohlc_pending','ohlc_incomplete'].includes(syncState));
      const rows=rawRows,latest=rows[rows.length-1],sync=status.meta?.session_sync||{},pendingCoverage=d.pending_session_coverage||{present:sync.ohlc_symbols||0,expected:sync.ohlc_expected||0},coverageText=pendingCoverage.expected?`OHLC ${formatVnDate(expectedDate)} có ${num(pendingCoverage.present,0)}/${num(pendingCoverage.expected,0)} mã; mã không có bản ghi không được tính là đứng giá.`:'';
      const historyDateLabel=pendingSync?`Có dữ liệu · ${formatVnDate(expectedDate)}`:(latest?.trading_date||'—');
      const historicalSymbolCount=overviewDataStore.bounds?.historical_symbols_with_data??status.historical_symbols_with_data;
      if(singleSessionDate){
        if(intradayBreadthRows.length){
          const netRows=intradayBreadthRows.map(r=>({...r,count:Number(r.advancing||0)-Number(r.declining||0)}));
          overviewChartHeading('imbalance-chart','Chênh lệch số mã tăng – giảm trong phiên','Theo phút · số mã tăng trừ số mã giảm');
          lineChart(document.querySelector('#imbalance-chart'),[{name:'Tăng trừ giảm',rows:netRows,color:'#008A45'}],'count','Chênh lệch số mã tăng trừ số mã giảm theo phút');
          setChartNote('imbalance-chart','Đường trên 0: số mã tăng nhiều hơn; dưới 0: số mã giảm nhiều hơn. Tính từ TradeMessage SSI đã lưu, so với giá đóng cửa phiên trước; không phải mất cân bằng sổ lệnh.');
          const finalPoint=intradayBreadthRows.at(-1);document.querySelector('#imbalance-reading').textContent=`Phiên ${formatVnDate(singleSessionDate)} đến ${formatVnTime(finalPoint.minute)}: ${num(finalPoint.advancing,0)} mã tăng, ${num(finalPoint.declining,0)} mã giảm, ${num(finalPoint.unchanged,0)} đứng giá trong ${num(finalPoint.observed_symbols,0)} mã đã có giao dịch SSI; mã còn lại chưa được tính.`;
        }else{
          overviewChartHeading('imbalance-chart','Chênh lệch số mã tăng – giảm trong phiên','Chưa có giao dịch SSI theo phút đã lưu');
          const other=document.querySelector('#imbalance-chart');if(other)other.innerHTML='<div class="empty-state">Chưa có dữ liệu TradeMessage SSI theo phút cho phiên đã chọn.</div>';
        }
      }else{
        // The OHLC breadth belongs to the breadth tab, never the spread panel.
        // The saved spread panel is filled from SSI minute bars separately.
      }
      overviewChartHeading('depth-chart','Độ sâu hai phía sổ lệnh','Các phiên có bar SSI trong khoảng lịch sử đang chọn');
      overviewChartHeading('imbalance-chart','Chênh lệch số mã tăng – giảm','Thống kê giá lịch sử; không phải mất cân bằng sổ lệnh');
      advanceDeclineChart(document.querySelector('#imbalance-chart'),rows);
      setChartNote('imbalance-chart','Mỗi cột là số mã tăng trừ số mã giảm trong phiên. Cột xanh phía trên 0: mã tăng nhiều hơn; cột đỏ dưới 0: mã giảm nhiều hơn. Đây là thống kê từ OHLC SSI, không phải mất cân bằng sổ lệnh.');
      const breadth=d.breadth_latest||{},selectedBoard=overviewDateParams().board,boardUniverse=selectedBoard==='ALL'?state.symbols.length:securitiesDirectory.filter(item=>String(item.board||'').toUpperCase()===selectedBoard).length,totalUniverse=Number(breadth.total_symbols)||boardUniverse;
      const missingComparable=breadth.no_comparison??Math.max(0,totalUniverse-Number(latest?.advancing||0)-Number(latest?.declining||0)-Number(latest?.unchanged||0));
      document.querySelector('#imbalance-reading').textContent=`Phiên ${latest?.trading_date?formatVnDate(latest.trading_date):'—'}: ${num(latest?.advancing,0)} mã tăng, ${num(latest?.declining,0)} mã giảm, ${num(latest?.unchanged,0)} đứng giá; ${num(missingComparable,0)} mã không đủ dữ liệu so sánh (trên ${num(totalUniverse,0)} mã).`;
      const intradaySavedDate=depthPayload?.session_date,intradaySavedLast=depthPayload?.rows?.at(-1)?.minute,intradayFreshness=intradaySavedDate?`Dữ liệu sổ lệnh cuối đã lưu: phiên ${formatVnDate(intradaySavedDate)}${intradaySavedLast?`, ${formatVnTime(intradaySavedLast)}`:''}.`:'Chưa có bar thanh khoản SSI đã lưu để đối chiếu.';
      document.querySelector('#overview-analysis').textContent=intradayBreadthRows.length?`Phiên ${formatVnDate(singleSessionDate)} · biểu đồ độ rộng chạy theo phút từ TradeMessage SSI đã lưu đến ${formatVnTime(intradayBreadthRows.at(-1).minute)}. Các biểu đồ OHLC khác vẫn là dữ liệu theo ngày; mã không có giao dịch SSI trong phiên không được tính là đứng giá. ${intradayFreshness}`:pendingSync?`Ngoài giờ giao dịch · phiên SSI ${formatVnDate(expectedDate)} được cập nhật từ ${num(pendingCoverage.present,0)}/${num(pendingCoverage.expected,0)} mã có OHLC; lưu gần nhất lúc ${fmtDateTime(status.meta?.data_as_of||status.data_as_of)}. Biểu đồ độ rộng dùng bản ghi có sẵn; mã thiếu bản ghi không được tính là đứng giá. Đây là OHLC lịch sử, không phải realtime hoặc spread/depth. ${intradayFreshness}`:`Ngoài giờ giao dịch · ${historicalSymbolCount==null?'chưa thống kê số mã có OHLC lịch sử SSI ở trạng thái nhanh':`OHLC lịch sử SSI cho ${num(historicalSymbolCount,0)} mã`}. Các thẻ và biểu đồ trên đang tóm tắt giá/khối lượng phiên ${latest?.trading_date?formatVnDate(latest.trading_date):'—'}; đây không phải chỉ số spread/depth của sổ lệnh. ${intradayFreshness}`;
    }else{
      const range=overviewDateParams(),d=await call(`/api/price-history?symbol=${encodeURIComponent(chosen)}&limit=500${range.query}`),rawRows=(d.series_by_symbol||{})[chosen]||[];
      const expectedDate=String(status.session_date||'').replaceAll('-','/'),rawLatest=rawRows[rawRows.length-1],actualDate=String(rawLatest?.trading_date||'').replaceAll('-','/'),syncState=status.meta?.session_sync?.status;
      const pendingSync=!!expectedDate&&(expectedDate!==actualDate||['not_started','closed_ohlc_pending','ohlc_incomplete'].includes(syncState));
      const rows=rawRows,latest=rows[rows.length-1],prior=rows[rows.length-2];
      const change=latest&&prior&&Number(prior.close_price)?(Number(latest.close_price)-Number(prior.close_price))*100/Number(prior.close_price):null;
      overviewChartHeading('spread-chart',`Giá đóng cửa lịch sử · ${chosen}`,'OHLC ngày SSI · di chuột để xem ngày và giá');
      lineChart(document.querySelector('#spread-chart'),[{name:chosen,rows,color:'#008A45'}],'close_price',`Giá đóng cửa ${chosen} · đồng/cổ phiếu`);
      setChartNote('spread-chart',`Một đường thể hiện giá đóng cửa SSI của riêng ${chosen}, đơn vị đồng/cổ phiếu; dữ liệu theo ngày, không phải quote realtime.`);
      overviewChartHeading('depth-chart','Độ sâu hai phía sổ lệnh','Các phiên có bar SSI trong khoảng lịch sử đang chọn');
      overviewChartHeading('imbalance-chart',`Biến động giá theo phiên · ${chosen}`,'Phần trăm thay đổi từ giá đóng cửa phiên trước');
      const moves=rows.map((r,i)=>({...r,value:i&&Number(rows[i-1].close_price)?(Number(r.close_price)-Number(rows[i-1].close_price))*100/Number(rows[i-1].close_price):null}));lineChart(document.querySelector('#imbalance-chart'),[{name:'Thay đổi giá',rows:moves,color:'#008A45'}],'value',`Thay đổi giá ${chosen} · %`);
      setChartNote('imbalance-chart',`Một đường là phần trăm thay đổi giá đóng cửa của ${chosen} so với phiên trước; không phải chỉ số mất cân bằng sổ lệnh.`);
      overviewChartHeading('overview-ranking',`Biên độ giá gần nhất · ${chosen}`,'Giá cao nhất trừ giá thấp nhất theo ngày');
      document.querySelector('#overview-ranking').innerHTML=latest?window.table(['Mã','Ngày','Cao nhất','Thấp nhất','Biên độ','Giá trị giao dịch'],[[`<b>${esc(chosen)}</b>`,esc(formatVnDate(latest.trading_date)),num(latest.high_price,0)+' đ',num(latest.low_price,0)+' đ',num(Number(latest.high_price)-Number(latest.low_price),0)+' đ',num(Number(latest.value||0)/1e9,2)+' tỷ']]):'<div class="empty-state">SSI chưa có OHLC cho mã đã chọn.</div>';
      document.querySelector('#imbalance-reading').textContent=latest?`${chosen} đóng cửa ${num(latest.close_price,0)} đ ngày ${formatVnDate(latest.trading_date)}; thay đổi phiên ${change==null?'—':num(change,2)+'%'}.`:'Chưa có OHLC lịch sử cho mã này.';
      document.querySelector('#overview-analysis').textContent=pendingSync?`Ngoài giờ giao dịch · Dữ liệu OHLC ngày ${formatVnDate(expectedDate)} chưa được đồng bộ từ SSI. Đang giữ dữ liệu gần nhất của ${chosen} ở phiên ${latest?.trading_date?formatVnDate(latest.trading_date):'—'} và đánh dấu rõ là dữ liệu cũ.`:`Ngoài giờ giao dịch · OHLC SSI của ${chosen}: đóng cửa ${num(latest?.close_price,0)} đ, khối lượng ${num(latest?.volume,0)} cổ phiếu, phiên ${latest?.trading_date?formatVnDate(latest.trading_date):'—'}. Các số liệu này là lịch sử, không phải quote sổ lệnh.`;
    }
    const statusText=document.querySelector('#overview-data-context');if(statusText)statusText.textContent=`WebSocket SSI ${status.connection_status==='connected'?'đã kết nối':'chưa kết nối'} · đăng ký quote ${status.subscription_status==='confirmed'?'đã xác nhận cho '+(status.subscribed_boards||[]).join(', '):status.subscription_status||'đang kiểm tra'}. Các thẻ thanh khoản dùng snapshot SSI đã lưu gần nhất; biểu đồ bối cảnh dùng OHLC theo ngày và được ghi riêng.`;
  }


  let overviewFiltersHydrated=false,overviewRefreshPromise=null,overviewRefreshQueued=false;
  const pendingVisibleLoads=new Map();
  function loadWhenNearViewport(key,selector,task){
    if(pendingVisibleLoads.has(key))return;
    const node=document.querySelector(selector);
    if(!node){pendingVisibleLoads.set(key,Promise.resolve().then(task).catch(()=>{}).finally(()=>pendingVisibleLoads.delete(key)));return;}
    const run=(scheduled=false)=>{
      if(pendingVisibleLoads.has(key)&&!scheduled)return;
      if(state.route!=='overview'){pendingVisibleLoads.delete(key);return;}
      const promise=Promise.resolve().then(task).catch(()=>{}).finally(()=>pendingVisibleLoads.delete(key));
      pendingVisibleLoads.set(key,promise);
    };
    if(!('IntersectionObserver' in window)){run();return;}
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){
        observer.disconnect();
        // Give the browser a paint before a history-heavy panel begins work.
        pendingVisibleLoads.set(key,'scheduled');
        window.requestAnimationFrame(()=>window.setTimeout(()=>run(true),0));
      }
    },{rootMargin:'240px 0px',threshold:0});
    pendingVisibleLoads.set(key,{observer});
    observer.observe(node);
  }
  async function loadSavedOverviewSpread(status){
    const node=document.querySelector('#spread-chart');if(!node)return;
    const date=latestCompletedOverviewDate(status,overviewDataStore.bounds),symbol=document.querySelector('#overview-symbol')?.value||'__all__';
    if(!date){overviewChartHeading('spread-chart','Spread trung vị theo thời gian','Chưa xác định được phiên SSI đã hoàn tất gần nhất.');node.innerHTML='<div class="empty-state">Chưa xác định được phiên SSI đã hoàn tất gần nhất.</div>';return;}
    overviewChartHeading('spread-chart',symbol==='__all__'?'Spread trung vị toàn bộ mã theo phút':`Spread theo phút · ${symbol}`,`Dữ liệu bar SSI đã lưu · phiên ${formatVnDate(date)}`);
    node.innerHTML='<div class="widget-skeleton" aria-label="Đang tải spread lịch sử SSI"></div>';
    try{
      const symbolQuery=symbol!=='__all__'?`&symbol=${encodeURIComponent(symbol)}`:'';
      const data=await call(`/api/intraday-profile?window_minutes=390${completedSessionQuery(date)}${symbolQuery}`),points=data.profile||[];
      if(!points.length){node.innerHTML=`<div class="empty-state">Chưa có bar SSI đã lưu để tính spread cho phiên ${esc(formatVnDate(date))}.</div>`;setChartNote('spread-chart','Dữ liệu spread lấy từ bar một phút SSI đã lưu; không thay bằng độ rộng tăng/giảm.');return;}
      const rows=points.map(point=>({minute:point.minute,spread_bps:point.median_spread_bps,sample_count:point.symbols_count,snapshot_count:point.snapshot_count}));
      lineChart(node,[{name:symbol==='__all__'?'Trung vị giữa các mã':`Mã ${symbol}`,rows,color:'#008A45'}],'spread_bps','Spread trung vị (điểm cơ bản, bps)');
      setChartNote('spread-chart',`Spread được tính từ bar một phút SSI đã lưu của phiên ${formatVnDate(date)}${symbol==='__all__'?' · trung vị giữa các mã':` · mã ${symbol}`}. Đây là chênh lệch bid/ask, khác với số mã tăng/giảm.`);
    }catch(error){
      const reason=error?.name==='AbortError'?'Backend chưa phản hồi trong 30 giây.':error?.message||'Lỗi kết nối không xác định.';
      node.innerHTML=`<div class="empty-state research-retry"><span>Chưa tải được spread lịch sử SSI: ${esc(reason)} Dữ liệu đã lưu không bị thay đổi.</span><button type="button" class="button button-secondary" data-retry-saved-spread>Thử tải lại</button></div>`;
    }
  }

  function loadSavedMarketBreadthChart(status){
    const node=document.querySelector('#imbalance-chart');if(!node)return;
    const currentDate=String(status?.session_date||status?.meta?.session_date||'').slice(0,10),
      active=['IN_SESSION','LUNCH_BREAK','PRE_OPEN','OPENING_AUCTION','CLOSING_AUCTION'].includes(status?.market_state||status?.meta?.state),
      board=overviewDataStore.filters.board||document.querySelector('#overview-board')?.value||'ALL',
      boardQuery=board!=='ALL'?`&board=${encodeURIComponent(board)}`:'',generation=overviewDataStore.generation,filterKey=overviewFilterKey(),
      explicitHistory=overviewDataStore.filters.preset!=='latest';
    node.innerHTML='<div class="widget-skeleton" aria-label="Đang tải độ rộng thị trường"></div>';
    const isCurrent=()=>generation===overviewDataStore.generation&&filterKey===overviewFilterKey()&&window.sliRoute==='overview';
    const renderSavedHistory=async(date,range)=>{
      const bounds=overviewDataStore.bounds||await loadOverviewDateBounds(),sessions=(bounds?.recent_sessions||[]).map(value=>String(value).slice(0,10)).filter(value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&value<=date);
      if(!sessions.length)return false;
      const params=new URLSearchParams({limit:'500'});
      if(range){if(range.from)params.set('from_date',range.from);if(range.to)params.set('to_date',range.to);}
      else{params.set('from_date',date);params.set('to_date',date);}
      if(board!=='ALL')params.set('board',board);
      const history=await call(`/api/market-breadth?${params.toString()}`),rows=history.rows||[];
      if(!rows.length)return false;
      if(!isCurrent())return true;
      overviewChartHeading('imbalance-chart','Độ rộng thị trường · số mã tăng/giảm theo phiên',`OHLC SSI đã lưu · ${formatVnDate(rows[0].trading_date)}${rows.length>1?` – ${formatVnDate(rows.at(-1).trading_date)}`:''}`);
      lineChart(node,[{name:'Mã tăng',rows:rows.map(r=>({...r,count:Number(r.advancing||0)})),color:'#008A45'},
        {name:'Mã giảm',rows:rows.map(r=>({...r,count:Number(r.declining||0)})),color:'#E2231A'}],
        'count','Số mã tăng / giảm theo phiên · OHLC SSI');
      const last=rows.at(-1),reading=document.querySelector('#imbalance-reading');
      if(reading)reading.textContent=`Phiên ${formatVnDate(last.trading_date)}: ${num(last.advancing,0)} mã tăng, ${num(last.declining,0)} mã giảm, ${num(last.unchanged,0)} đứng giá theo OHLC SSI đã lưu.`;
      setChartNote('imbalance-chart',`Đang hiển thị dữ liệu OHLC SSI đã lưu đến phiên hoàn tất ${formatVnDate(last.trading_date)}. Đây là độ rộng theo phiên, không phải realtime theo phút.`);
      return true;
    };
    const load=async()=>{
      try{
        const bounds=overviewDataStore.bounds||await loadOverviewDateBounds(),date=latestCompletedOverviewDate(status,bounds)||currentDate;
        if(!date){node.innerHTML='<div class="empty-state">Chưa xác định được phiên SSI đã hoàn tất gần nhất.</div>';return;}
        const range=explicitHistory?overviewDateParams():null;
        overviewChartHeading('imbalance-chart','Độ rộng thị trường · số mã tăng/giảm theo phút',`${active&&!explicitHistory?'Phiên SSI đã hoàn tất gần nhất':'Phiên '+formatVnDate(date)} · dữ liệu đã lưu`);
        if(explicitHistory){const loaded=await renderSavedHistory(date,range);if(!loaded&&isCurrent())node.innerHTML='<div class="empty-state">Chưa có OHLC SSI đã lưu trong khoảng phiên đang chọn.</div>';return;}
        const data=await call(`/api/market-breadth-intraday?session_date=${encodeURIComponent(date)}${boardQuery}`);
        if(!isCurrent())return;
        const points=data.rows||[];
        if(!points.length){const loaded=await renderSavedHistory(date,null);if(!loaded)node.innerHTML='<div class="empty-state">Chưa có giao dịch hoặc OHLC SSI đã lưu cho phiên hoàn tất gần nhất.</div>';return;}
        const series=[
          {name:'Mã tăng',rows:points.map(p=>({...p,count:Number(p.advancing||0)})),color:'#008A45'},
          {name:'Mã giảm',rows:points.map(p=>({...p,count:Number(p.declining||0)})),color:'#E2231A'}
        ];
        lineChart(node,series,'count','Số mã tăng / giảm theo phút · giao dịch SSI đã lưu');
        const last=points.at(-1),reading=document.querySelector('#imbalance-reading');
        if(reading)reading.textContent=`Đến ${formatVnTime(last.minute)} phiên ${formatVnDate(date)}: ${num(last.advancing,0)} mã tăng, ${num(last.declining,0)} mã giảm, ${num(last.unchanged,0)} đứng giá trong ${num(last.observed_symbols,0)} mã đã có giao dịch.`;
        setChartNote('imbalance-chart',`Dữ liệu TradeMessage SSI đã lưu của phiên ${formatVnDate(date)}; không dùng phiên đang diễn ra. Mã chưa phát sinh giao dịch không bị tính là đứng giá. Có ${num(last.observed_symbols,0)}/${num(last.total_symbols,0)} mã được quan sát ở điểm cuối.`);
      }catch{
        if(!isCurrent())return;
        try{const bounds=overviewDataStore.bounds||await loadOverviewDateBounds(),date=latestCompletedOverviewDate(status,bounds)||currentDate,loaded=date&&await renderSavedHistory(date,explicitHistory?overviewDateParams():null);if(!loaded)node.innerHTML='<div class="empty-state">Chưa tải được dữ liệu độ rộng SSI đã lưu. Vui lòng thử lại.</div>';}
        catch{node.innerHTML='<div class="empty-state">Chưa tải được độ rộng thị trường từ DB SSI. Vui lòng thử lại.</div>';}
      }
    };
    return load();
  }
  function scheduleOverviewBackground(windowMinutes,status,profileData=null){
    const range=overviewDateParams(),key=`${range.from}|${range.to}|${windowMinutes}`;
    loadWhenNearViewport(`turnover:${key}`,'#market-turnover-chart',()=>loadMarketTurnover());
    loadWhenNearViewport(`trades:${key}`,'#live-trade-tape',()=>loadTradeTape());
    loadWhenNearViewport(`ranking:${key}`,'#overview-ranking',()=>loadOverviewRanking(windowMinutes,status));
  }
  function refreshOverviewForFilter(){if(overviewRefreshPromise)overviewRefreshQueued=true;return enhancedOverview();}
  async function enhancedOverview(){
    if(overviewRefreshPromise)return overviewRefreshPromise;
    overviewRefreshPromise=(async()=>{
    let overviewCoreRendered=false;
    try{
      const previousLatestDate=overviewDataStore.bounds?.latest_date;
      const freshBounds=await loadOverviewDateBounds();
      if(overviewFiltersHydrated&&freshBounds?.latest_date&&previousLatestDate&&freshBounds.latest_date!==previousLatestDate&&overviewDataStore.filters.preset!=='custom')setOverviewRange(overviewDataStore.filters.preset||'1y');
      if(!overviewFiltersHydrated){
        const params=new URLSearchParams(location.search),preset=params.get('preset'),board=params.get('board')||'ALL';
        const boardSelect=document.querySelector('#overview-board');if(boardSelect)boardSelect.value=board;
        if(['latest','5s','10s','20s','30s','1m','3m','6m','1y','3y','5y','all'].includes(preset))setOverviewRange(preset);
        else if(params.get('from')||params.get('to')){const from=document.querySelector('#overview-history-from'),to=document.querySelector('#overview-history-to');if(from)from.value=params.get('from')||earliestStoredDate();if(to)to.value=params.get('to')||latestStoredDate();overviewDataStore.filters.preset='custom';overviewDataStore.filters.dateFrom=from?.value||'';overviewDataStore.filters.dateTo=to?.value||'';syncOverviewUrl();}
        else setOverviewRange('latest');
        overviewFiltersHydrated=true;
      }
      await enhancedSymbols();
      const spreadSymbol=document.querySelector('#overview-symbol')?.value||'__all__',chosen='__all__',windowMinutes=Number(document.querySelector('#overview-limit')?.value||60);
      overviewDataStore.filters.symbol=spreadSymbol;overviewDataStore.filters.chartWindow=windowMinutes;overviewDataStore.filters.board=document.querySelector('#overview-board')?.value||'ALL';syncOverviewUrl();
      const status=await call('/api/status');
      overviewDataStore.status=status;overviewDataStore.latestCompletedSessionDate=latestCompletedOverviewDate(status,freshBounds);
      syncOverviewHistoricalDate(status,freshBounds);
      const marketClosed=status.market_state==='CLOSED',summaryWindowMinutes=windowMinutes;
      if(marketClosed){
        // Start persisted turnover loading immediately; history panels below can
        // take much longer on a large SQLite database.
        void loadMarketLiquidity(status);
        const snapshotRequest=call(`/api/overview?summary_only=true&window_minutes=${summaryWindowMinutes}${chosen!=='__all__'?'&symbol='+encodeURIComponent(chosen):''}`).catch(()=>null);
         const historyRequest=(async()=>{try{await showHistoricalInOverview(chosen,status);}catch{
          const analysis=document.querySelector('#overview-analysis');
          if(analysis)analysis.textContent='Chưa tải được OHLC lịch sử SSI; các biểu đồ thanh khoản vẫn được giữ riêng.';
        }})();
         const spreadHistoryRequest=loadSavedOverviewSpread(status);
         const snapshot=await snapshotRequest;renderOverviewLiquidityKpis(snapshot,chosen,summaryWindowMinutes,status);await Promise.all([historyRequest,spreadHistoryRequest]);renderOverviewLiquidityKpis(snapshot,chosen,summaryWindowMinutes,status);
        // Open the dashboard as soon as its main historical view is ready.
        // Secondary panels run sequentially so a reload does not fan out heavy DB reads.
        scheduleOverviewBackground(windowMinutes,status);
        return;
      }
      const [d,profileData]=await Promise.all([
        call(`/api/overview?summary_only=true&window_minutes=${summaryWindowMinutes}${chosen!=='__all__'?'&symbol='+encodeURIComponent(chosen):''}`),
        (chartHistoryMode.spread||overviewDataStore.latestCompletedSessionDate)?call(`/api/intraday-profile?window_minutes=${windowMinutes}${chartHistoryMode.spread?overviewDateParams().query:completedSessionQuery(overviewDataStore.latestCompletedSessionDate)}${spreadSymbol!=='__all__'?'&symbol='+encodeURIComponent(spreadSymbol):''}`):Promise.resolve({profile:[],note:'Chưa xác định được phiên SSI đã hoàn tất gần nhất.'})
      ]);
      restoreLiquidityOverviewHeadings();
      const groups=d.series_by_symbol||{},active=chosen==='__all__'?Object.keys(groups):[chosen],rows=active.flatMap(s=>groups[s]||[]),valid=rows.filter(r=>r.validation_status==='valid');
      const med=(arr)=>{arr=arr.filter(v=>v!=null&&Number.isFinite(Number(v))).map(Number).sort((a,b)=>a-b);return arr.length?(arr[(arr.length-1)>>1]+arr[arr.length>>1])/2:null;};
      renderOverviewLiquidityKpis(d,chosen,summaryWindowMinutes,status);
      document.querySelector('#overview-symbol-label').textContent=spreadSymbol==='__all__'?'Tất cả mã':spreadSymbol;
      const chartRows=(profileData.profile||[]).map(p=>({minute:p.minute,spread_bps:p.median_spread_bps,total_depth_value:p.median_total_depth_value,queue_imbalance:p.median_queue_imbalance,sample_count:p.symbols_count,snapshot_count:p.snapshot_count}));
      const allMode=spreadSymbol==='__all__',line=[{name:allMode?'Trung vị giữa các mã':'Mã '+spreadSymbol,rows:chartRows,color:'#008A45'}];
      overviewChartHeading('spread-chart',allMode?'Spread trung vị toàn bộ mã theo phút':`Spread theo phút · ${spreadSymbol}`,chartHistoryMode.spread?`Lịch sử · ${num(profileData.sessions_count||0,0)} phiên · ${overviewDateParams().from||'đầu dữ liệu'} đến ${overviewDateParams().to||'mới nhất'}`:`Phiên lịch sử đã hoàn tất gần nhất · ${formatVnDate(overviewDataStore.latestCompletedSessionDate||profileData.session_date||'')}`);
      const liveMarket=['IN_SESSION','LUNCH_BREAK'].includes(status.market_state);
      if(!liveMarket)overviewChartHeading('imbalance-chart',allMode?'Mất cân bằng trung vị toàn bộ mã':`Mất cân bằng mua/bán · ${spreadSymbol}`,`Chỉ số từ cùng bar một phút đã hoàn tất`);
      lineChart(document.querySelector('#spread-chart'),line,'spread_bps','Spread trung vị (điểm cơ bản, bps)');
      if(liveMarket){const breadthNode=document.querySelector('#imbalance-chart');if(breadthNode)breadthNode.innerHTML='<div class="empty-state">Độ rộng được tải từ phiên SSI đã hoàn tất gần nhất khi mở tab này.</div>';}
      else lineChart(document.querySelector('#imbalance-chart'),line,'queue_imbalance','Mất cân bằng bid/ask (tỷ lệ)');
      overviewCoreRendered=true;
      const method='Mỗi phút: lấy trung vị snapshot hợp lệ của từng mã, rồi lấy trung vị giữa các mã. Hai biểu đồ spread dùng cùng tập bar, cùng cách tính và cùng số mã tham gia; phút hiện tại chưa hoàn tất bị loại.';
      setChartNote('spread-chart',`${allMode?'Tất cả mã. ':`Chỉ ${spreadSymbol}. `}${method} Số mã tham gia hiển thị khi rê chuột.`);
      if(!liveMarket)setChartNote('imbalance-chart',`${allMode?'Tất cả mã. ':`Chỉ ${chosen}. `}${method} Dương nghiêng về khối lượng bid, âm nghiêng về ask.`);
      const freshness=!status.market_session_expected?'Ngoài giờ liên tục; đang xem các bar SSI đã hoàn tất gần nhất.':status.processing_delayed?'Luồng SSI đang nhận dữ liệu nhưng bộ lưu có độ trễ.':'SSI đang trong phiên liên tục.';
      const context=document.querySelector('#overview-data-context');if(context)context.textContent=`${freshness} Spread, độ sâu và bản đồ dùng dữ liệu SSI của phiên đã hoàn tất gần nhất (${formatVnDate(overviewDataStore.latestCompletedSessionDate||profileData.session_date||'')}); biểu đồ độ rộng tăng/giảm nằm trong tab lịch sử và không làm mới realtime. Xếp hạng và thanh khoản thị trường tiếp tục cập nhật realtime khi đang giao dịch. KPI vẫn lấy quote mới nhất trong cửa sổ ${windowMinutes} phút.`;
      const reading=document.querySelector('#imbalance-reading');if(reading&&!liveMarket){const value=med(valid.map(r=>r.queue_imbalance));reading.textContent=value==null?'Chưa đủ quote hợp lệ để diễn giải.':Math.abs(value)<.1?'Khối lượng hai phía tương đối cân bằng ở quote mới nhất mỗi mã.':value>0?`Khối lượng bid trội hơn, trung vị ${num(value,3)}.`:`Khối lượng ask trội hơn, trung vị ${num(value,3)}.`;}
      const analysis=document.querySelector('#overview-analysis');if(analysis)analysis.textContent=`Phạm vi KPI: ${num(active.length,0)} mã có quote trong cửa sổ, ${num(valid.length,0)} quote hợp lệ (mỗi mã tối đa một quote mới nhất). Phạm vi biểu đồ: bar một phút đã hoàn tất trong ${windowMinutes} phút. Nguồn SSI FastConnect; đơn vị và phép tính được ghi dưới từng biểu đồ.`;
      scheduleOverviewBackground(windowMinutes,status,profileData);
      if(document.querySelector('[data-overview-saved-tab="breadth"][aria-selected="true"]'))void loadSavedMarketBreadthChart(status);
      if(document.querySelector('[data-overview-saved-tab="market-history"][aria-selected="true"]')){void historicalPriceChart(chosen,500);void loadSavedOhlcLeaders(status);}
    }catch(e){const node=document.querySelector('#spread-chart');if(overviewCoreRendered){const panel=document.querySelector('#overview-ranking');if(panel&&!panel.querySelector('.ranking-board'))panel.innerHTML='<div class="ranking-empty">Bảng xếp hạng đang tải chưa thành công; dữ liệu biểu đồ vẫn được giữ.</div>';}else{const hasPrior=!!node?.dataset.widgetReady;if(hasPrior){for(const url of ['/api/overview','/api/market-depth','/api/rankings','/api/intraday-profile','/api/trades','/api/market-leaders'])setOverviewWidgetState(url,'stale');}else if(node)node.innerHTML='<div class="empty-state research-retry"><span>Chưa tải được biểu đồ thanh khoản trong cửa sổ đã chọn.</span><button type="button" class="button button-secondary" id="retry-overview">Thử lại</button></div>';}}
    })().finally(()=>{overviewRefreshPromise=null;if(overviewRefreshQueued){overviewRefreshQueued=false;setTimeout(()=>void enhancedOverview(),0);}});
    return overviewRefreshPromise;
  }
  async function enhancedDetail(){
    const analysis=document.querySelector('#detail-analysis');
    const ticker=document.querySelector('#detail-symbol')?.value;
    if(!ticker)return;
    try{
      const detailFrom=document.querySelector('#detail-history-from')?.value,detailTo=document.querySelector('#detail-history-to')?.value;
      const detailRange=`${detailFrom?'&from_date='+encodeURIComponent(detailFrom):''}${detailTo?'&to_date='+encodeURIComponent(detailTo):''}`;
      const d=await call('/api/detail/'+encodeURIComponent(ticker)+'?window_sessions=5'+detailRange);
      const widget=name=>d.widgets?.[name]?.status==='ready'?d.widgets[name].data:null;
      const company=widget('company'),book=widget('orderbook'),k=widget('kpis'),charts=widget('charts'),history=widget('history');
      const profile=document.querySelector('#company-profile');
      if(company){profile.querySelector('h2').textContent=company.name||ticker;profile.querySelector('p').textContent=`Mã ${ticker} · ${company.board||'—'}`;profile.querySelector('.company-sector').textContent=company.board||'Cổ phiếu';}
      const companyName=document.querySelector('#detail-company-name');if(companyName)companyName.textContent=company?.name||ticker;
      const statusLabels={quote:'Có quote trong phiên',stale:'Quote cũ',no_quote:'Không có quote trong phiên',one_sided:'Sổ lệnh một phía',outside_session:'Ngoài phiên'};
      const heading=document.querySelector('#view-detail .page-heading > div > p:last-child');
      if(heading)heading.textContent=`${statusLabels[d.state]||'Chưa có dữ liệu'} · Cập nhật theo mốc ${window.fmtTime(d.as_of)} giờ Việt Nam · ${d.quote_age_seconds==null?'chưa có tuổi dữ liệu':`quote ${num(d.quote_age_seconds,0)} giây trước`}.`;
      const latest=book;
      overviewCard('detail-spread','Spread mua–bán',k?.spread_bps==null?'—':num(k.spread_bps),`${k?.spread_ticks==null?'—':num(k.spread_ticks,1)+' tick'} · ${k?.spread_percentile==null?'chưa đủ baseline cùng pha':`phân vị ${num(k.spread_percentile,0)}% trên ${num(k.spread_baseline_count,0)} bar`}`);
      overviewCard('detail-bid-depth','Độ sâu bên mua',num(k?.bid_depth_value,0),`Top 3 · ${k?.depth_percentile==null?'chưa đủ lịch sử cùng pha':`phân vị ${num(k.depth_percentile,0)}%`}`);
      overviewCard('detail-ask-depth','Độ sâu bên bán',num(k?.ask_depth_value,0),'Top 3 mức giá đầu · đồng × cổ phiếu');
      overviewCard('detail-imbalance','Mất cân bằng khối lượng chờ',num(k?.queue_imbalance,3),'Chỉ báo theo khối lượng (−1 đến +1)');
      overviewCard('detail-value-imbalance','Mất cân bằng giá trị chờ',num(k?.value_imbalance,3),'Khác với mất cân bằng khối lượng (queue imbalance)');
      overviewCard('detail-valid','Cảnh báo đang hoạt động',k?.active_alert_count==null?'—':num(k.active_alert_count,0),d.baseline_eligible?'Đủ điều kiện baseline':'Chưa đủ lịch sử để so sánh');
      document.querySelector('#detail-snapshots').textContent=`${num(d.valid_snapshot_count,0)} / ${num(d.snapshot_count,0)} snapshot hợp lệ · ${d.source==='ssi'?'SSI':'nguồn hiện tại'}`;
      const orderbook=document.querySelector('#orderbook'),bookTime=document.querySelector('#book-time'),bookValidity=document.querySelector('#book-validity');
      if(orderbook)renderOrderbookLadder(latest,d.quote_time,d.state);
      if(bookTime){const age=Math.max(0,Number(d.quote_age_seconds)||0),ageLabel=age<60?'vừa cập nhật':age<3600?`${Math.floor(age/60)} phút trước`:age<86400?`${Math.floor(age/3600)} giờ ${Math.floor(age%3600/60)} phút trước`:`${Math.floor(age/86400)} ngày ${Math.floor(age%86400/3600)} giờ trước`;bookTime.textContent=d.quote_time?`Snapshot ${window.fmtTime(d.quote_time)} · ${formatVnDate(d.quote_time)} · ${ageLabel}`:'Chưa có thời điểm quote';}
      if(bookValidity){bookValidity.textContent=statusLabels[d.state]||'Chưa có quote';bookValidity.classList.toggle('outside-session',d.state==='outside_session');bookValidity.classList.toggle('stale-quote',d.state==='stale');}
      const depthHeading=document.querySelector('#view-detail .detail-depth-panel .panel-heading p');
      if(depthHeading)depthHeading.textContent='Giá trị bid/ask theo bar một phút · dùng cùng khoảng phiên với biểu đồ spread';
      if(charts){
        const spreadRows=charts.spread||[];
        overviewChartHeading('detail-spread-chart',`Spread theo thời gian · ${ticker}`,`${charts.session_dates?.length||0} phiên có bar trong khoảng chọn · mốc ${window.fmtTime(d.as_of)} · ${charts.baseline_eligible?'mốc tham chiếu dùng phiên trước':'chưa đủ dữ liệu tham chiếu'}`);
        const lines=[{name:'Spread mã '+ticker,rows:spreadRows,color:'#008A45'}];
        if(charts.baseline_eligible){lines.push({name:'Ngưỡng thuận lợi P25',rows:spreadRows.map(r=>({...r,spread_bps:r.baseline_p25})),color:'#8aa897'},{name:'Ngưỡng căng thẳng P90',rows:spreadRows.map(r=>({...r,spread_bps:r.baseline_p90})),color:'#b6c8bd'});}
        lineChart(document.querySelector('#detail-spread-chart'),lines,'spread_bps',`Spread ${ticker} · điểm cơ bản (bps)`);
        window.renderDepthChart('#detail-depth-chart',(charts.depth||[]).map(r=>({...r,bid_depth_value:r.bid,ask_depth_value:r.ask})));
      }else{
        ['#detail-spread-chart','#detail-depth-chart'].forEach(sel=>{const node=document.querySelector(sel);if(node)node.innerHTML='<div class="empty-state">Biểu đồ chưa có dữ liệu trong cửa sổ thời gian đã chọn.</div>';});
      }
      if(analysis){
        const stateText={quote:'Quote mới trong phiên; có thể xem spread, độ sâu và mô phỏng trong giới hạn dữ liệu đang niêm yết.',stale:'Quote đã quá ngưỡng cập nhật trong phiên. Sổ lệnh được đánh dấu cũ; không dùng để mô phỏng.',no_quote:'Chưa có quote hợp lệ trong phiên. Chỉ hiển thị OHLC lịch sử nếu có.',one_sided:'Sổ lệnh chỉ có dữ liệu một phía; phía thiếu và mô phỏng tương ứng bị giới hạn.',outside_session:'Ngoài giờ giao dịch; quote gần nhất chỉ mang tính lịch sử.'};
        const h=history,latestPrice=h?.latest,prior=h?.prior;
        analysis.innerHTML=`<span class="eyebrow">DIỄN GIẢI DỮ LIỆU</span><h2>${esc(company?.name||ticker)} · ${esc(ticker)}</h2><p>${esc(stateText[d.state]||'Chưa đủ dữ liệu để xác định trạng thái quote.')}${k?.spread_percentile==null?' Chưa đủ lịch sử cùng pha để tính phân vị spread.':` Spread hiện tại ở phân vị ${num(k.spread_percentile,0)}% trên ${num(k.spread_baseline_count,0)} bar baseline.`}</p><p>${latestPrice?`OHLC gần nhất: ${esc(formatVnDate(latestPrice.trading_date))} đóng cửa ${num(latestPrice.close_price,0)} đồng; khối lượng ${num(latestPrice.volume,0)} cổ phiếu. Có giao dịch trong ${num(h.sessions_with_trades_in_last_5,0)} trên 5 phiên gần nhất; lần giao dịch gần nhất ${esc(h.last_trade_date?formatVnDate(h.last_trade_date):'—')}.`:'Chưa có dữ liệu OHLC ngày đã lưu.'}</p><p>Biểu đồ chỉ thể hiện ${esc(ticker)}. Baseline dùng các bar phút hợp lệ của chính mã này, cùng pha phiên và các phiên trước; biểu đồ độ sâu dùng giá trị niêm yết top 3 bid và ask. Mọi khối trên trang dùng cùng mốc ${window.fmtTime(d.as_of)} giờ Việt Nam.</p>`;
      }
      const alerts=widget('alerts')||[],historyAlerts=widget('alerts_history')||[],alertContext=d.alert_context||{},alertBox=document.querySelector('#detail-alerts');
      if(alertBox){
        const fallback=alertContext.mode==='ohlc_fallback';
        const baselineInsufficient=!fallback&&!alerts.length&&d.baseline_eligible===false&&Number(d.baseline_sessions_need||0)>0;
        const baselineHave=num(d.baseline_sessions_have,0),baselineNeed=num(d.baseline_sessions_need,0);
        const ohlcDate=alertContext.fallback_ohlc_date?formatVnDate(alertContext.fallback_ohlc_date):null;
        const sessionDate=alertContext.latest_bar_session?formatVnDate(alertContext.latest_bar_session):null;
        const lagSeconds=alertContext.fallback_reason==='live_quote_stale'?alertContext.quote_age_seconds:alertContext.processing_lag_seconds;
        const reason=alertContext.fallback_reason==='no_orderbook_bar'?'Chưa có bar sổ lệnh mới nhất.':alertContext.fallback_reason==='live_quote_stale'?'Quote SSI quá cũ trong phiên.':'Chưa xác nhận đã đánh giá xong bar sổ lệnh mới nhất.';
        const contextNote=fallback?`${reason}${lagSeconds!=null?` Độ trễ khoảng ${num(lagSeconds,0)} giây.`:''} Đang lấy mốc OHLC SSI gần nhất${ohlcDate?` (${ohlcDate})`:''}${alertContext.fallback_ohlc_close!=null?`; đóng cửa ${num(alertContext.fallback_ohlc_close,0)} đồng`:''}${alertContext.fallback_ohlc_volume!=null?`; khối lượng ${num(alertContext.fallback_ohlc_volume,0)} cổ phiếu`:''}. OHLC không có spread/độ sâu nên không suy diễn cảnh báo thanh khoản từ dữ liệu này.`:`Cảnh báo đang hoạt động chỉ lấy từ bar sổ lệnh SSI phiên gần nhất${sessionDate?` (${sessionDate})`:''}${alertContext.evaluated_through?` · đã đánh giá đến ${window.fmtTime(alertContext.evaluated_through)}`:''}${baselineInsufficient?` · baseline ${baselineHave}/${baselineNeed} phiên`:''}. Lịch sử cảnh báo đã lưu được liệt kê bên dưới.`;
        const contextHtml=`<div class="detail-alert-context${fallback?' is-fallback':''}" role="status">${esc(contextNote)}</div>`;
        const alertTable=alerts.length?window.table(['Loại cảnh báo','Mức độ','Thời điểm','Diễn giải'],alerts.slice(0,10).map(a=>{
          const severity=String(a.severity||'medium').toLowerCase(),severityLabel=({low:'Thấp',medium:'Trung bình',high:'Cao'})[severity]||severity;
          return [`<span class="detail-alert-kind">${esc(alertName(a.alert_type))}</span>`,`<span class="detail-alert-severity severity-${esc(severity)}">${esc(severityLabel)}</span>`,esc(fmtDateTime(a.triggered_at)),esc(a.explanation)];
        })).replace('<div class="table-wrap">','<div class="table-wrap detail-alert-table-wrap">'):
          `<div class="empty-state detail-alert-empty${baselineInsufficient?' is-unverified':''}"><span class="detail-alert-empty-mark">${fallback||baselineInsufficient?'i':'✓'}</span><b>${fallback?'Chưa thể xác nhận cảnh báo thanh khoản phiên mới nhất':baselineInsufficient?'Chưa đủ dữ liệu nền để đánh giá cảnh báo':'Phiên gần nhất chưa có cảnh báo đang hoạt động'}</b><small>${fallback?'Mốc OHLC lịch sử chỉ cung cấp giá và khối lượng; cảnh báo spread/độ sâu cần dữ liệu sổ lệnh đã được đánh giá.':baselineInsufficient?`Mã mới có ${baselineHave}/${baselineNeed} phiên baseline. Chưa đủ mẫu để xác định ngưỡng; điều này không có nghĩa là thanh khoản bình thường.`:'Cảnh báo mới sẽ xuất hiện khi bar SSI của phiên được đánh giá đủ điều kiện.'}</small></div>`;
        const historyTable=historyAlerts.length?window.table(['Loại cảnh báo','Mức độ','Thời điểm','Trạng thái lưu','Diễn giải'],historyAlerts.slice(0,20).map(a=>{
          const severity=String(a.severity||'medium').toLowerCase(),severityLabel=({low:'Thấp',medium:'Trung bình',high:'Cao'})[severity]||severity;
          const sameSession=String(a.triggered_at||'').slice(0,10)===String(alertContext.latest_bar_session||'').slice(0,10);
          const statusLabel=a.status==='resolved'?'Đã kết thúc':a.status==='active'?(sameSession?'Đã lưu · phiên gần nhất':'Phiên trước'):(a.status||'Đã lưu');
          return [`<span class="detail-alert-kind">${esc(alertName(a.alert_type))}</span>`,`<span class="detail-alert-severity severity-${esc(severity)}">${esc(severityLabel)}</span>`,esc(fmtDateTime(a.triggered_at)),`<span class="detail-alert-record-status ${a.status==='resolved'?'is-resolved':'is-recorded'}">${esc(statusLabel)}</span>`,esc(a.explanation)];
        })).replace('<div class="table-wrap">','<div class="table-wrap detail-alert-table-wrap">'):'<div class="empty-state detail-alert-history-empty">Chưa có cảnh báo lịch sử nào được lưu cho mã này.</div>';
        const historyTitle=`Lịch sử cảnh báo đã lưu <span>${num(historyAlerts.length,0)} bản ghi gần nhất</span>`;
        const historyHtml=`<section class="detail-alert-history"><h3>${historyTitle}</h3><p>Các cảnh báo SSI từng được ghi cho mã này; không phụ thuộc việc cảnh báo còn hoạt động ở phiên gần nhất.</p>${historyTable}</section>`;
        alertBox.innerHTML=contextHtml+alertTable+historyHtml;
      }
      const historyRows=history?.rows||[],historyTable=document.querySelector('#detail-history-table'),historySummary=document.querySelector('#detail-history-summary');if(historySummary)historySummary.textContent=historyRows.length?`${historyRows.length} phiên · ${num(history?.sessions_with_trades_in_last_5,0)}/5 phiên có giao dịch · gần nhất ${history?.last_trade_date?formatVnDate(history.last_trade_date):'—'}`:'Chưa có OHLC lịch sử';if(historyTable){const recent=historyRows.slice(-30).reverse();historyTable.innerHTML=recent.length?window.table(['Ngày','Mở cửa','Cao nhất','Thấp nhất','Đóng cửa','Khối lượng','Ghi chú'],recent.map((r,i)=>{const prev=recent[i+1],gap=prev&&Math.abs((new Date(r.trading_date)-new Date(prev.trading_date))/86400000)>4;return [esc(formatVnDate(r.trading_date)),num(r.open_price,0),num(r.high_price,0),num(r.low_price,0),num(r.close_price,0),num(r.volume,0),gap?'Có khoảng trống lịch ngày':''];})):'<div class="empty-state">Chưa có giá lịch sử được lưu cho mã này.</div>';}
      
      window.latestBookwalkSnapshot=latest;
      const canWalk=['quote','outside_session'].includes(d.state)&&latest&&!(['bid','ask'].some(side=>latest[`${side}_price_1`]==null||latest[`${side}_volume_1`]==null));
      ['#bookwalk-run','#bookwalk-side','#bookwalk-quantity','#bookwalk-slippage'].forEach(sel=>{const el=document.querySelector(sel);if(el)el.disabled=!canWalk;});
      const result=document.querySelector('#bookwalk-result');if(result&&!canWalk)result.textContent=d.state==='stale'?'Quote đã cũ trong phiên; mô phỏng đang tắt để tránh dùng sổ lệnh không cập nhật.':'Chỉ mô phỏng khi đã lưu đủ hai phía sổ lệnh.';
      const bookwalkHeading=document.querySelector('#bookwalk-panel .panel-heading p');if(bookwalkHeading)bookwalkHeading.textContent=d.state==='outside_session'?`Ngoài phiên · mô phỏng trên sổ lệnh cuối phiên ${d.quote_time?window.fmtTime(d.quote_time):''}`:'Ước lượng trên sổ lệnh SSI gần nhất; không gửi lệnh';
      const run=document.querySelector('#bookwalk-run');if(run&&canWalk)run.onclick=()=>runBookwalk(ticker);
    }catch(e){if(analysis)analysis.textContent='Không thể tải nội dung trang lúc này. Vui lòng thử lại sau.';}
  }
  async function runBookwalk(ticker){const node=document.querySelector('#bookwalk-result');if(!node)return;const quantity=Number(document.querySelector('#bookwalk-quantity')?.value),side=document.querySelector('#bookwalk-side')?.value||'buy',slippage=document.querySelector('#bookwalk-slippage')?.value;if(!Number.isFinite(quantity)||quantity<100){node.textContent='Khối lượng phải từ 100 cổ phiếu trở lên.';return;}node.textContent='Đang tính trên ảnh chụp dữ liệu (snapshot) gần nhất…';try{const q=new URLSearchParams({side,quantity:String(quantity)});if(slippage!=='')q.set('max_slippage_bps',slippage);const r=await fetch(`/api/bookwalk/${encodeURIComponent(ticker)}?${q}`,{method:'POST'});if(!r.ok)throw Error('HTTP '+r.status);const d=await r.json();if(document.querySelector('#detail-symbol')?.value!==ticker)return;if(d.status==='unavailable'){node.textContent='Chưa đủ quote hợp lệ để mô phỏng sổ lệnh.';return;}const terms=(d.fills||[]).map(f=>`${num(f.level_price)} × ${num(f.quantity,0)}`).join(' + ')||'—',book=window.latestBookwalkSnapshot||{},prefix=side==='buy'?'ask':'bid',visibleQty=[1,2,3].reduce((sum,i)=>sum+Math.floor((Number(book[`${prefix}_volume_${i}`])||0)/100)*100,0),mid=(Number(d.mid_price)||0),vwap=(Number(d.vwap)||0),midCalc=`(${num(book.bid_price_1)} + ${num(book.ask_price_1)}) ÷ 2 = ${num(d.mid_price)}`,slipCalc=side==='buy'?`(${num(vwap)} − ${num(mid)}) ÷ ${num(mid)} × 10.000`:`(${num(mid)} − ${num(vwap)}) ÷ ${num(mid)} × 10.000`;node.innerHTML=`<div class="kpi-grid"><article class="kpi-card"><span>Lượng trong ba mức giá đầu đáp ứng</span><strong>${num(d.filled_quantity,0)}</strong><small>${(Number(d.fill_ratio||0)*100).toFixed(1)}% khối lượng yêu cầu</small></article><article class="kpi-card"><span>Giá bình quân theo khối lượng mô phỏng (VWAP)</span><strong>${num(d.vwap)}</strong><small>${d.levels_reached} mức giá được sử dụng</small></article><article class="kpi-card"><span>Trượt giá so với giá giữa (mid-price)</span><strong>${num(d.slippage_bps)} điểm cơ bản (bps)</strong><small>${esc(statusName(d.status==='full'?'full':'partial'))}</small></article><article class="kpi-card"><span>Thanh khoản ba mức giá đầu</span><strong>${num(visibleQty,0)}</strong><small>Cổ phiếu khả dụng trong ảnh chụp dữ liệu (snapshot)</small></article><article class="kpi-card"><span>Khối lượng tối đa theo ngưỡng</span><strong>${d.q_max_within_slippage==null?'—':num(d.q_max_within_slippage,0)}</strong><small>Với ngưỡng ${num(d.max_slippage_bps)} điểm cơ bản (bps)</small></article></div><div class="bookwalk-calculation"><h3>Thay số từ ảnh chụp dữ liệu</h3><p><b>Giá giữa (mid-price)</b> = ${midCalc}</p><p><b>Giá bình quân theo khối lượng (VWAP)</b> = (${terms}) ÷ ${num(d.filled_quantity,0)} = <b>${num(d.vwap)}</b></p><p><b>Trượt giá ${side==='buy'?'mua':'bán'}</b> = ${slipCalc} = <b>${num(d.slippage_bps)} điểm cơ bản (bps)</b></p><p><b>Tỷ lệ khớp mô phỏng</b> = ${num(d.filled_quantity,0)} ÷ ${num(quantity,0)} = <b>${(Number(d.fill_ratio||0)*100).toFixed(1)}%</b></p></div><p><b>Lưu ý:</b> ${num(d.fill_ratio*100,1)}% nghĩa là khối lượng yêu cầu được lượng đang niêm yết trong ba mức giá đầu đáp ứng trên ảnh chụp dữ liệu này; không phải xác suất lệnh thật sẽ khớp. Sổ lệnh có thể đổi hoặc bị hủy trước khi đặt lệnh.</p><p>${esc(d.disclaimer||'Ước lượng tĩnh; không gửi lệnh.')}</p>`;}catch(e){node.textContent='Không thể mô phỏng lúc này. Hãy thử lại khi có quote mới.';}}
  // This declaration intentionally replaces the legacy renderer above so the
  // server walk is tied to the exact quote currently shown in the ladder.
  async function runBookwalk(ticker){
    const node=document.querySelector('#bookwalk-result');if(!node)return;
    const quantity=Number(document.querySelector('#bookwalk-quantity')?.value),side=document.querySelector('#bookwalk-side')?.value||'buy',slippage=document.querySelector('#bookwalk-slippage')?.value,book=window.latestBookwalkSnapshot||{};
    if(!Number.isFinite(quantity)||quantity<100){node.textContent='Khối lượng phải từ 100 cổ phiếu trở lên.';return;}
    const snapshotAt=book.source_ts_vn||book.received_at_vn||book.received_at_utc;if(!snapshotAt){node.textContent='Chưa xác định được thời điểm của sổ lệnh đang hiển thị.';return;}
    node.textContent='Đang tính trên đúng ảnh chụp sổ lệnh đang hiển thị…';
    try{
      const q=new URLSearchParams({side,quantity:String(quantity),snapshot_at:snapshotAt});if(slippage!=='')q.set('max_slippage_bps',slippage);
      const response=await fetch(`/api/bookwalk/${encodeURIComponent(ticker)}?${q}`,{method:'POST'});if(!response.ok)throw Error('HTTP '+response.status);
      const data=await response.json();if(document.querySelector('#detail-symbol')?.value!==ticker)return;
      if(data.status==='unavailable'){node.textContent='Không thể dùng đúng sổ lệnh đang hiển thị để mô phỏng. Hãy tải lại mã.';return;}
      if(data.snapshot_at!==snapshotAt){node.textContent='Sổ lệnh đã đổi trong lúc tính. Hãy bấm mô phỏng lại để ghép đúng thời điểm.';return;}
      book.__fills=(data.fills||[]).map(fill=>({...fill,side}));renderOrderbookLadder(book,data.snapshot_at,data.market_state==='CLOSED'?'outside_session':'quote');
      const terms=(data.fills||[]).map(fill=>`${num(fill.level_price,0)} × ${num(fill.quantity,0)}`).join(' + ')||'—',midCalc=`(${num(book.bid_price_1,0)} + ${num(book.ask_price_1,0)}) ÷ 2 = ${num(data.mid_price,2)}`,slipCalc=side==='buy'?`(${num(data.vwap,2)} − ${num(data.mid_price,2)}) ÷ ${num(data.mid_price,2)} × 10.000`:`(${num(data.mid_price,2)} − ${num(data.vwap,2)}) ÷ ${num(data.mid_price,2)} × 10.000`;
      node.innerHTML=`<div class="bookwalk-result-grid"><article><small>Lượng mô phỏng đáp ứng</small><strong>${num(data.filled_quantity,0)} cổ phiếu</strong><span>${num(Number(data.fill_ratio||0)*100,1)}% · ${data.status==='full'?'đủ lượng hiển thị':'vượt độ sâu đang hiển thị'}</span></article><article><small>Giá bình quân theo khối lượng (VWAP)</small><strong>${num(data.vwap,2)} đồng</strong><span>${num(data.levels_reached,0)} mức giá được dùng</span></article><article><small>Trượt giá so với giá giữa</small><strong>${num(data.slippage_bps,2)} bps</strong><span>So với snapshot ${esc(data.snapshot_at)}</span></article></div><div class="bookwalk-calculation"><b>Giá giữa</b> ${midCalc}<br><b>VWAP</b> (${terms}) ÷ ${num(data.filled_quantity,0)} = ${num(data.vwap,2)}<br><b>Trượt giá ${side==='buy'?'mua':'bán'}</b> ${slipCalc} = ${num(data.slippage_bps,2)} bps</div><p>${esc(data.disclaimer||'Ước lượng tĩnh trên sổ lệnh hiển thị; không gửi lệnh.')}</p>`;
    }catch(_){node.textContent='Không thể mô phỏng lúc này. Hãy thử lại khi có sổ lệnh hợp lệ.';}
  }
  function bind(){
    syncChartHistoryButtons();
    bindOverviewChartTabs();
    let overviewFilterTimer=0;
    const closeCustomRange=()=>{const panel=document.querySelector('#overview-custom-range-popover'),button=document.querySelector('#overview-custom-toggle');if(panel)panel.hidden=true;button?.setAttribute('aria-expanded','false');};
    const queueOverviewRefresh=()=>{window.clearTimeout(overviewFilterTimer);for(const entry of overviewDataStore.inflight.values())entry.controller.abort();overviewDataStore.inflight.clear();overviewDataStore.generation++;overviewDataStore.filterKey=overviewFilterKey();overviewFilterTimer=window.setTimeout(()=>void refreshOverviewForFilter(),300);};
    document.querySelector('#overview-symbol')?.addEventListener('change',event=>{overviewDataStore.filters.symbol=event.target.value||'__all__';syncOverviewUrl();updateOverviewFilterPresentation();void loadSpreadProfileView();});
    document.querySelector('#overview-board')?.addEventListener('change',event=>{overviewDataStore.filters.board=event.target.value||'ALL';syncOverviewUrl();updateOverviewFilterPresentation();queueOverviewRefresh();});
    document.addEventListener('change',event=>{const select=event.target?.closest?.('[data-overview-window]');if(!select)return;const minutes=Number(select.value);if(![30,60,390].includes(minutes))return;const hidden=document.querySelector('#overview-limit');if(hidden)hidden.value=String(minutes);overviewDataStore.filters.chartWindow=minutes;document.querySelectorAll('[data-overview-window]').forEach(node=>node.value=String(minutes));liquidityMapCache=null;syncOverviewUrl();updateOverviewFilterPresentation();queueOverviewRefresh();});
    document.querySelector('#overview-custom-toggle')?.addEventListener('click',()=>{const panel=document.querySelector('#overview-custom-range-popover'),button=document.querySelector('#overview-custom-toggle');if(!panel||!button)return;panel.hidden=!panel.hidden;button.setAttribute('aria-expanded',String(!panel.hidden));if(!panel.hidden)document.querySelector('#overview-history-from')?.focus();});
    document.querySelectorAll('#overview-custom-cancel,#overview-custom-cancel-secondary').forEach(button=>button.addEventListener('click',closeCustomRange));
    document.addEventListener('click',event=>{if(!event.target?.closest?.('#overview-history-controls'))closeCustomRange();});
    document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!document.querySelector('#overview-custom-range-popover')?.hidden)closeCustomRange();if(event.key==='Enter'&&event.target?.matches?.('#overview-history-from,#overview-history-to')){event.preventDefault();document.querySelector('#overview-history-apply')?.click();}});
    ['#overview-history-from','#overview-history-to'].forEach(selector=>document.querySelector(selector)?.addEventListener('input',event=>maskDateInput(event.target)));
    document.querySelector('#market-liquidity-board')?.addEventListener('change',()=>void loadMarketLiquidity(state.status,true));
    document.addEventListener('click',event=>{if(event.target?.closest?.('[data-retry-market-liquidity]'))void loadMarketLiquidity(state.status||overviewDataStore.status||{},true);});
    document.querySelector('#ranking-board')?.addEventListener('change',()=>baseRankings?.());
    document.addEventListener('click',event=>{const historyButton=event.target?.closest?.('[data-overview-history]');if(historyButton){const key=historyButton.dataset.overviewHistory;if(key in chartHistoryMode){chartHistoryMode[key]=!chartHistoryMode[key];syncChartHistoryButtons();if(key==='spread')void loadSpreadProfileView();else if(key==='depth')void loadOverviewDepth(Number(document.querySelector('#overview-limit')?.value||60));}return;}if(event.target?.closest?.('[data-retry-spread]')){void loadSpreadProfileView();return;}if(event.target?.closest?.('[data-retry-saved-spread]')){void loadSavedOverviewSpread(overviewDataStore.status||state.status||{});return;}if(event.target?.id==='retry-market-turnover'){void loadMarketTurnover();return;}const button=event.target?.closest?.('[data-turnover-metric]');if(!button)return;const metric=button.dataset.turnoverMetric;if(!['value','volume'].includes(metric)||metric===turnoverMetric)return;turnoverMetric=metric;turnoverSignature='';loadMarketTurnover();});
    document.addEventListener('click',async event=>{
      const snapshotWindowButton=event.target?.closest?.('[data-overview-window-preset]');
      if(snapshotWindowButton){const minutes=Number(snapshotWindowButton.dataset.overviewWindowPreset);if(![30,60].includes(minutes))return;const hidden=document.querySelector('#overview-limit');if(hidden)hidden.value=String(minutes);overviewDataStore.filters.chartWindow=minutes;document.querySelectorAll('[data-overview-window]').forEach(node=>node.value=String(minutes));liquidityMapCache=null;syncOverviewUrl();updateOverviewFilterPresentation();queueOverviewRefresh();return;}
      const overviewPreset=event.target?.closest?.('[data-overview-range]');
      if(overviewPreset){
        const range=overviewPreset.dataset.overviewRange,selection=String(Date.now())+Math.random();window.__sliOverviewPresetSelection=selection;
        setOverviewRange(range);closeCustomRange();queueOverviewRefresh();
        void loadOverviewDateBounds().then(()=>{if(window.__sliOverviewPresetSelection!==selection||overviewDataStore.filters.preset!==range)return;const before=overviewDateParams();setOverviewRange(range);const after=overviewDateParams();if(before.from!==after.from||before.to!==after.to)queueOverviewRefresh();});
        return;
      }
      if(event.target?.id==='overview-clear-custom'){
        setOverviewRange('latest');queueOverviewRefresh();return;
      }
      if(event.target?.id==='overview-history-apply'){
        const fromInput=document.querySelector('#overview-history-from'),toInput=document.querySelector('#overview-history-to'),error=document.querySelector('#overview-history-error'),latest=latestStoredDate(),earliest=earliestStoredDate();
        const showError=(selector,message)=>{const input=document.querySelector(selector),node=document.querySelector(selector==='#overview-history-from'?'#overview-from-error':'#overview-to-error');if(input)input.setAttribute('aria-invalid',String(Boolean(message)));if(node){node.textContent=message||'';node.hidden=!message;}};
        showError('#overview-history-from','');showError('#overview-history-to','');if(error){error.hidden=true;error.textContent='';}
        const fromParsed=parseDateInput(fromInput?.value),toParsed=parseDateInput(toInput?.value);
        if(fromParsed.error){showError('#overview-history-from',fromParsed.error);fromInput?.focus();return;}
        if(toParsed.error){showError('#overview-history-to',toParsed.error);toInput?.focus();return;}
        const from=fromParsed.iso,to=toParsed.iso,today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
        if(from>to){showError('#overview-history-from','Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');fromInput?.focus();return;}
        if(from>today||to>today){showError(to>today?'#overview-history-to':'#overview-history-from','Không thể chọn ngày trong tương lai.');return;}
        if(from<earliest||to<earliest){showError(from<earliest?'#overview-history-from':'#overview-history-to',`Ngày không được trước dữ liệu SSI (${formatVnDate(earliest)}).`);return;}
        const checkButton=document.querySelector('#overview-history-apply');if(checkButton){checkButton.disabled=true;checkButton.textContent='Đang kiểm tra phiên…';}
        const board=document.querySelector('#overview-board')?.value||'ALL';
        const hasSession=async iso=>{
          const known=(overviewDataStore.bounds?.recent_sessions||[]).map(value=>String(value).slice(0,10));if(known.includes(iso))return true;
          const day=new Date(`${iso}T12:00:00+07:00`).getUTCDay();if(day===0||day===6)return false;
          const query=new URLSearchParams({limit:'20',metric:'value',from_date:iso,to_date:iso});if(board!=='ALL')query.set('board',board);
          try{const response=await fetch(`/api/market-turnover?${query}`,{cache:'no-store'});if(!response.ok)return null;const data=await response.json();return (data.rows||[]).some(row=>String(row.trading_date||'').replaceAll('/','-').slice(0,10)===iso);}catch{return null;}
        };
        try{
          for(const [selector,iso] of [['#overview-history-from',from],['#overview-history-to',to]]){
            const valid=await hasSession(iso);if(valid!==true){const message=valid===false?'Ngày này không có phiên SSI có dữ liệu. Hãy chọn ngày giao dịch khác.':'Chưa kiểm tra được lịch phiên SSI. Hãy thử lại.';showError(selector,message);document.querySelector(selector)?.focus();return;}
          }
          setOverviewDateInput('#overview-history-from',from);setOverviewDateInput('#overview-history-to',to);
          const historyFrom=document.querySelector('#history-from-date'),historyTo=document.querySelector('#history-to-date');if(historyFrom)historyFrom.value=from;if(historyTo)historyTo.value=to;
          overviewDataStore.filters.preset='custom';overviewDataStore.filters.dateFrom=from;overviewDataStore.filters.dateTo=to;syncOverviewUrl();document.querySelectorAll('[data-overview-range]').forEach(button=>button.classList.remove('active'));updateOverviewFilterPresentation();closeCustomRange();queueOverviewRefresh();
        }finally{if(checkButton){checkButton.disabled=false;checkButton.textContent='Áp dụng khoảng này';}}
        return;
      }
      const detailPreset=event.target?.closest?.('[data-detail-range]');
      if(detailPreset){await loadOverviewDateBounds();setDetailRange(detailPreset.dataset.detailRange);void enhancedDetail();return;}
      if(event.target?.id==='detail-history-apply'){
        const from=document.querySelector('#detail-history-from')?.value,to=document.querySelector('#detail-history-to')?.value;
        if(from&&to&&from>to){const node=document.querySelector('#detail-spread-chart');if(node)node.innerHTML='<div class="empty-state">Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.</div>';return;}
        document.querySelectorAll('[data-detail-range]').forEach(button=>button.classList.remove('active'));void enhancedDetail();return;
      }
    });
    document.addEventListener('click',event=>{if(event.target?.id==='retry-overview')void enhancedOverview();});
    document.addEventListener('click',event=>{if(event.target?.closest?.('[data-retry-overview]'))void refreshOverviewForFilter();});
    document.addEventListener('click',event=>{if(event.target?.closest?.('[data-retry-trades]'))void loadTradeTape(true);});
    document.addEventListener('click',event=>{if(event.target?.closest?.('[data-retry-ranking]')){overviewRankingCache=null;void loadOverviewRanking(Number(document.querySelector('#overview-limit')?.value||60),window.MarketClock?.get?.()||{},true);}});
    ['#detail-history-from','#detail-history-to'].forEach(selector=>document.querySelector(selector)?.addEventListener('change',()=>document.querySelectorAll('[data-detail-range]').forEach(button=>button.classList.remove('active'))));
    document.addEventListener('click',async event=>{
      const preset=event.target?.closest?.('[data-history-range]');
      if(preset){await loadOverviewDateBounds();setHistoryRange(preset.dataset.historyRange);const chosen=document.querySelector('#overview-symbol')?.value||'__all__';if(chosen!=='__all__')historicalPriceChart(chosen,500);return;}
      if(event.target?.id==='history-apply-dates'){
        const from=document.querySelector('#history-from-date')?.value,to=document.querySelector('#history-to-date')?.value,note=document.querySelector('#historical-price-note'),chosen=document.querySelector('#overview-symbol')?.value||'__all__';
        if(from&&to&&from>to){if(note)note.textContent='Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.';return;}
        historyRange='custom';document.querySelectorAll('[data-history-range]').forEach(button=>button.classList.remove('active'));if(chosen!=='__all__')historicalPriceChart(chosen,500);
      }
    });
    ['#history-from-date','#history-to-date'].forEach(selector=>document.querySelector(selector)?.addEventListener('change',()=>{
      historyRange='custom';document.querySelectorAll('[data-history-range]').forEach(button=>button.classList.remove('active'));
    }));
    document.addEventListener('click',e=>{if(e.target?.closest?.('[data-retry-liquidity-map]')){liquidityMapCache=null;loadResearchPanels(null,Number(document.querySelector('#overview-limit')?.value||60),overviewDataStore.status||state.status||window.MarketClock?.get?.()||{},{map:true});}});
  }
  function init(){
    setupMarketBackground();addBrandAndNavigation();
    try{bind();}catch(error){console.error('Không thể khởi tạo một số điều khiển giao diện.',error);}
    document.addEventListener('click',event=>{if(!event.target?.closest?.('.rank-symbol')&&!event.target?.closest?.('#overview-ranking-tooltip'))hideRankingPopover();});
    document.querySelector('#overview-symbol')?.addEventListener('focus',populateOverviewSymbolOptions);
    document.querySelector('#overview-symbol')?.addEventListener('pointerdown',populateOverviewSymbolOptions);
    document.addEventListener('keydown',event=>{if(event.key==='Escape')hideRankingPopover();});
    window.renderOverviewSpreadRanking=renderOverviewSpreadRanking;
    window.enhancedOverviewInstalled=true;
    window.loadOverview=enhancedOverview;window.loadDetail=enhancedDetail;window.loadRankings=enhancedRankings;
    window.loadMethodology=enhancedMethodology;
    let refreshing=false,liveOverviewRefreshPromise=null;
    window.refreshLiveOverview=()=>{if(state.route!=='overview'||document.hidden)return Promise.resolve();if(liveOverviewRefreshPromise)return liveOverviewRefreshPromise;const meta=window.MarketClock?.get?.()||{},status={...meta,market_state:meta.market_state||meta.state},windowMinutes=Number(document.querySelector('#overview-limit')?.value||overviewDataStore.filters.chartWindow||60),tasks=[loadOverviewRanking(windowMinutes,status),loadMarketLiquidity(status)];liveOverviewRefreshPromise=Promise.allSettled(tasks).finally(()=>{liveOverviewRefreshPromise=null;});return liveOverviewRefreshPromise;};
    window.enhancedRefresh=async()=>{if(refreshing)return;refreshing=true;try{if(state.route==='overview')await enhancedOverview();if(state.route==='detail')await enhancedDetail();if(state.route==='rankings')await enhancedRankings();if(state.route==='watchlist')await window.loadWatchlist?.(true,true);}finally{refreshing=false;}};
    let lastMarketRefreshKey='';
    window.MarketClock?.subscribe(meta=>{const key=[meta?.state||meta?.market_state,meta?.phase,meta?.session_date].join('|');if(!key||key===lastMarketRefreshKey)return;lastMarketRefreshKey=key;window.enhancedRefresh();});
    if(!document.querySelector('#application').classList.contains('hidden'))window.setRoute(state.route||'overview');
  }
  if(document.readyState==='loading'){
    document.addEventListener('DOMContentLoaded',init,{once:true});
  }else{init();}

  function runHistorySearch(input){
    historySearch=input.value.trim();historyPage=1;
    const exact=state.symbols.find(symbol=>symbol.toUpperCase()===historySearch.toUpperCase());
    const selector=document.querySelector('#overview-symbol');
    if(exact&&selector){selector.value=exact;void historicalPriceChart(exact,500);}
    else{if(selector)selector.value='__all__';void historicalPriceChart('__all__',500);}
  }
  document.addEventListener('input',e=>{if(e.target?.id==='history-symbol-search'){clearTimeout(historyTimer);historyTimer=setTimeout(()=>runHistorySearch(e.target),250);}});
  document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target?.id==='history-symbol-search'){e.preventDefault();clearTimeout(historyTimer);runHistorySearch(e.target);}});
  document.addEventListener('click',e=>{const symbolButton=e.target?.closest?.('[data-history-symbol]');if(symbolButton){const symbol=symbolButton.dataset.historySymbol,selector=document.querySelector('#overview-symbol'),search=document.querySelector('#history-symbol-search');if(selector)selector.value=symbol;if(search)search.value=symbol;historySearch=symbol;enhancedOverview();return;}if(e.target?.id==='history-prev'){historyPage=Math.max(1,historyPage-1);historicalPriceChart('__all__',500);}if(e.target?.id==='history-next'){historyPage++;historicalPriceChart('__all__',500);}});
})();




