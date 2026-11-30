(() => {
  const q = (s, root = document) => root.querySelector(s);
  const qa = (s, root = document) => Array.from(root.querySelectorAll(s));
  const tabs = ["flow", "coverage", "formulas", "parameters", "limits"];
  const cache = { formulas: null, method: null, parameters: null, coverage: null, selectedSession: null };
  let pipelineTimer = null;
  let pipelineLoading = false;
  let activeTab = "flow";
  let initialized = false;
  const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  const fmt = (value, digits = 1) => value == null || !Number.isFinite(Number(value)) ? "—" : Number(value).toLocaleString("vi-VN", {maximumFractionDigits:digits});
  const stamp = value => {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    const parts = new Intl.DateTimeFormat("vi-VN", {timeZone:"Asia/Ho_Chi_Minh",day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"}).formatToParts(date);
    const part = type => parts.find(item => item.type === type)?.value || "";
    return part("day")+"/"+part("month")+"/"+part("year")+" "+part("hour")+":"+part("minute")+":"+part("second")+" +07:00";
  };
  const api = async path => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 7000);
    try {
      const response = await fetch(path, {headers:{Accept:"application/json"},signal:controller.signal});
      if (!response.ok) throw new Error("Máy chủ trả mã "+response.status+".");
      return await response.json();
    } finally { clearTimeout(timeout); }
  };
  const setSummary = data => {
    if (!data) return;
    const state = data.collection_state || {};
    const stateCell = q("#dh-state")?.parentElement;
    if (q("#dh-source")) q("#dh-source").textContent = "SSI FastConnect";
    if (q("#dh-state")) { const queue=Number(state.queue_total||0); q("#dh-state").textContent=(state.label||"Chưa xác định")+(queue>0?" · "+fmt(queue,0)+" mục chờ ghi":""); }
    if (stateCell) stateCell.dataset.tone = state.tone || "neutral";
    if (q("#dh-received")) q("#dh-received").textContent = stamp(state.last_received_at || state.last_persisted_at || data.last_persisted_at || data.last_data_at);
    if (q("#datahub-updated")) q("#datahub-updated").textContent = "Cập nhật trạng thái lúc "+stamp(state.updated_at);
  };
  window.sliDatahubUpdateStatus = setSummary;
  function stopPipelinePolling() { clearInterval(pipelineTimer); pipelineTimer = null; }
  function setTab(tab, writeHash = true) {
    if (!tabs.includes(tab)) tab = "flow";
    activeTab = tab;
    qa(".datahub-tabs [role=tab]").forEach(button => {
      const selected = button.dataset.tab === tab;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    qa(".datahub-panel").forEach(panel => { panel.hidden = panel.dataset.panel !== tab; });
    if (writeHash && location.hash !== "#tab="+tab) history.replaceState(null, "", location.pathname+location.search+"#tab="+tab);
    stopPipelinePolling();
    if (tab === "flow") { void loadPipeline(); pipelineTimer = setInterval(() => { if (activeTab === "flow" && !document.hidden) void loadPipeline(); }, 5000); }
    if (tab === "coverage") void loadCoverage();
    if (tab === "formulas") void loadFormulas();
    if (tab === "parameters") void loadParameters();
    if (tab === "limits") void loadLimits();
  }
  window.addEventListener("sli-route-start", event => { if (event.detail?.route !== "methodology") stopPipelinePolling(); });
  window.addEventListener("sli-route-loading", event => { if (event.detail?.route === "methodology") setTab(new URLSearchParams(location.hash.slice(1)).get("tab") || "flow", false); });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopPipelinePolling();
    else if (activeTab === "flow" && q("#view-methodology")?.classList.contains("hidden") === false) { void loadPipeline(); pipelineTimer = setInterval(() => { if (!document.hidden && activeTab === "flow") void loadPipeline(); }, 5000); }
  });
  function init() {
    if (!q("#view-methodology")) return;
    if (initialized) return;
    initialized = true;
    window.loadMethodology = () => Promise.resolve();
    qa(".datahub-tabs [role=tab]").forEach(button => button.addEventListener("click", () => setTab(button.dataset.tab)));
    q(".datahub-tabs")?.addEventListener("keydown", event => {
      if (!["ArrowLeft","ArrowRight","Home","End"].includes(event.key)) return;
      event.preventDefault();
      const selected = tabs.indexOf(activeTab);
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length-1 : (selected+(event.key === "ArrowRight" ? 1 : -1)+tabs.length)%tabs.length;
      const button = q('[data-tab="'+tabs[next]+'"]');
      button?.focus(); setTab(tabs[next]);
    });
    window.addEventListener("hashchange", () => { if (q("#view-methodology")?.classList.contains("hidden") === false) setTab(new URLSearchParams(location.hash.slice(1)).get("tab") || "flow", false); });
    document.addEventListener("click", event => {
      if (event.target.closest("[data-refresh-flow]")) { void loadPipeline(); return; }
      if (event.target.closest("[data-open-coverage]")) { setTab("coverage"); return; }
      const routeButton = event.target.closest("#dh-formula-detail [data-route]");
      if (routeButton) { event.preventDefault(); window.setRoute?.(routeButton.dataset.route); return; }
      const node = event.target.closest("[data-pipeline-node]");
      if (node) showPipelineDetail(node.dataset.pipelineNode);
      const formula = event.target.closest("[data-formula]");
      if (formula) renderFormula(formula.dataset.formula);
      const session = event.target.closest("[data-session]");
      if (session) { cache.selectedSession = session.dataset.session; void loadQuality(cache.selectedSession); }
    });
    document.addEventListener("input", event => { if (event.target.closest("#dh-formula-detail")) calculateExample(); });
    void loadCoverage();
    if (window.sliRoute === "methodology") setTab(new URLSearchParams(location.hash.slice(1)).get("tab") || "flow", false);
  }
  async function loadPipeline() {
    const box = q("#dh-pipeline");
    if (!box || document.hidden || activeTab !== "flow" || pipelineLoading) return;
    pipelineLoading = true;
    try {
      const data = await api("/api/meta/pipeline");
      box.innerHTML = data.nodes.map((node,index) => '<button type="button" class="datahub-node" data-tone="'+esc(node.tone)+'" data-pipeline-node="'+esc(node.id)+'" aria-pressed="false" aria-label="'+esc(node.title+": "+node.metric)+'"><span class="node-dot" aria-hidden="true"></span><b>'+esc(node.title)+'</b><small>'+esc(node.metric)+'</small>'+(index < data.nodes.length-1 ? '<i class="datahub-link" data-tone="'+esc(data.links[index] || "idle")+'" aria-hidden="true"></i>' : "")+'</button>').join("");
      q("#dh-flow-status").textContent = data.state === "RUNNING" ? "Dữ liệu đang chảy" : (data.nodes.find(node=>node.id==="collector")?.metric || "Chưa rõ");
      box.dataset.pipeline = JSON.stringify(data.nodes);
      box.dataset.errors = JSON.stringify(data.errors || []);
      const pending=Number(data.queue_total||0);
      q("#dh-flow-status").textContent=pending>0?"Còn dữ liệu chờ ghi · "+fmt(pending,0):data.nodes.find(node=>node.id==="collector")?.metric||"Chưa rõ";
      q("#dh-flow-status").dataset.tone=pending>0?"warning":data.tone||"neutral";
      showPipelineDetail(pending>0?"queue":"collector",data);
    } catch (error) {
      box.innerHTML = '<div class="datahub-empty" role="status">Không tải được sơ đồ luồng: '+esc(error.message)+'. Dải trạng thái đầu trang vẫn hiển thị thông tin chung.</div>';
    } finally { pipelineLoading = false; }
  }
  function showPipelineDetail(id, supplied = null) {
    const box=q("#dh-pipeline");if(!box)return;
    let nodes=supplied?.nodes;let errors=supplied?.errors;
    try { nodes ||= JSON.parse(box.dataset.pipeline || "[]"); errors ||= JSON.parse(box.dataset.errors || "[]"); } catch (_) { nodes=[];errors=[]; }
    const node=nodes.find(item=>item.id===id);if(!node)return;
    const detail=q("#dh-flow-detail");
    qa("[data-pipeline-node]").forEach(button=>button.setAttribute("aria-pressed",String(button.dataset.pipelineNode===id)));
    const errorsHtml=(errors||[]).map(item=>'<li><time>'+esc(stamp(item.at))+'</time><span>'+esc(item.message)+'</span></li>').join("");
    const rates="Tốc độ nhận / ghi hiện tại: "+(supplied?.quote_received_per_second == null ? "— / —" : fmt(supplied.quote_received_per_second)+" / "+fmt(supplied.quote_persisted_per_second)+" bản ghi/giây");
    const oldest=supplied?.oldest_pending_note || "Tuổi mục cũ nhất chưa có trường đo riêng trong nhịp bộ thu thập.";
    detail.innerHTML='<div class="datahub-detail-primary"><h3>'+esc(node.title)+'</h3><p>'+esc(node.detail)+'</p><div class="datahub-detail-metric"><b>'+esc(node.metric)+'</b><small>Mốc liên quan: '+esc(stamp(node.at))+' · '+esc(rates)+' · '+esc(oldest)+'</small></div><div class="datahub-detail-actions"><button type="button" class="datahub-action" data-refresh-flow>Cập nhật trạng thái</button><button type="button" class="datahub-action" data-open-coverage>Độ phủ và chất lượng</button></div></div><div class="datahub-errors"><h3>Lỗi gần nhất</h3><ul>'+errorsHtml+'</ul><p class="datahub-hint">Lỗi được lấy từ các lượt thu thập đã ghi; khi còn hàng đợi, dữ liệu chưa được xác nhận đầy đủ trong cơ sở dữ liệu chính.</p></div>';
  }
  async function loadCoverage() {
    const box=q("#dh-heatmap");if(!box)return;
    if(!cache.coverage)box.innerHTML='<div class="datahub-empty">Đang tải tổng hợp phiên…</div>';
    try {
      const data=await api("/api/meta/coverage?sessions=10");cache.coverage=data;
      const job=data.summary_job||{};
      const latest=data.sessions?.[0];
      const latestExpected=Number(latest?.expected_cells_total||0);
      const latestObserved=Number(latest?.observed_cells_total||0);
      const latestCoverage=latestExpected>0?latestObserved/latestExpected:Number(latest?.coverage_ratio||0);
      q("#dh-coverage").textContent=latest?fmt(latestCoverage*100)+"% · "+latest.session_date:"Chưa có phiên";
      q("#dh-coverage-job").textContent=job.running?"Đang tổng hợp "+(job.done||0)+"/"+(job.total||0)+" phiên":(job.error?"Lỗi tổng hợp":data.sessions?.length?"SSI · dữ liệu đã lưu":"Chưa có phiên");
      if(job.error)q("#dh-coverage-job").title=job.error;
      const backlogNote=data.pending_queue>0?'<p class="datahub-backlog-note" role="status">Còn '+fmt(data.pending_queue,0)+' mục trong hàng đợi bộ thu thập; bản đồ chỉ mô tả dữ liệu đã lưu và có thể thiếu các mục này.</p>':"";
      if(!data.sessions?.length){box.innerHTML='<div class="datahub-empty">Chưa có tổng hợp phiên SSI. Bảng sẽ hiện khi có phiên được ghi nhận.</div>';return;}
      const quality=latest.quality||{};
      const validTotal=Number(quality.total_records||0),validRecords=Number(quality.valid_records||0);
      const validRate=validTotal>0?validRecords/validTotal:null;
      const observedSymbols=Number(latest.symbol_count||0),expectedSymbols=Number(latest.expected_symbols||0);
      const summary='<div class="datahub-coverage-summary" aria-label="Giải thích các tỷ lệ độ phủ">'
        +'<div><span>Ô mã–phút có bar liên tục</span><strong>'+fmt(latestObserved,0)+' / '+fmt(latestExpected,0)+'</strong><small>'+fmt(latestCoverage*100)+'% trên lịch liên tục toàn danh mục</small></div>'
        +'<div><span>Mã có bar trong phiên</span><strong>'+(expectedSymbols>0?fmt(observedSymbols,0)+' / '+fmt(expectedSymbols,0):'Chưa có số liệu')+'</strong><small>Mã cổ phiếu có ít nhất một bar / toàn bộ mã trong danh mục SSI</small></div>'
        +'<div><span>Bản tin hợp lệ đã nhận</span><strong>'+(validRate==null?'Chưa có số liệu':fmt(validRate*100)+'%')+'</strong><small>'+(validTotal>0?fmt(validRecords,0)+' / '+fmt(validTotal,0)+' bản tin; mẫu số riêng':'Chưa có bản tổng hợp chất lượng')+'</small></div>'
        +'</div>';
      const head='<div class="heat-row heat-head"><b>Phiên</b><div class="heat-cells">'+Array.from({length:36},(_,i)=>'<span>'+(i%6===0?String(9+Math.floor(i/6)).padStart(2,"0")+":00":"")+'</span>').join("")+'</div><b>Độ phủ</b></div>';
      const rows=data.sessions.map(row=>{
        const heat=row.heat||Array(36).fill(null);const bars=row.bars_by_bin||Array(36).fill(0);const snapshots=row.snapshots_by_bin||Array(36).fill(0);
        const cells=heat.map((value,i)=>{
          const minute=i*10;const lunch=minute>=150&&minute<240;
          const tone=value==null?"unknown":value>=80?"high":value>=40?"mid":"low";
          const h=9+Math.floor(i/6),nextH=9+Math.floor((i+1)/6);
          const title=lunch?"Nghỉ trưa":String(h).padStart(2,"0")+":"+String((i%6)*10).padStart(2,"0")+"–"+String(nextH).padStart(2,"0")+":"+String(((i+1)%6)*10).padStart(2,"0")+" · "+(value==null?"chưa tổng hợp":value+"% độ phủ")+" · "+fmt(bars[i],0)+" bar · "+fmt(snapshots[i],0)+" snapshot";
          return '<span class="heat-cell '+(lunch?"lunch":tone)+'" title="'+esc(title)+'" aria-label="'+esc(title)+'"></span>';
        }).join("");
        const expected=Number(row.expected_cells_total||0),observed=Number(row.observed_cells_total||0);
        const ratio=(expected>0?observed/expected:Number(row.coverage_ratio||0))*100;const label=ratio>=80?"Đủ":ratio>0?"Một phần":"Chỉ giá ngày";
        return '<button class="heat-row" data-session="'+esc(row.session_date)+'" aria-label="Phiên '+esc(row.session_date)+', độ phủ '+fmt(ratio)+' phần trăm"><strong>'+esc(row.session_date)+'</strong><div class="heat-cells">'+cells+'</div><span class="heat-coverage">'+fmt(ratio)+'% · '+label+'</span></button>';
      }).join("");
      box.innerHTML=backlogNote+summary+'<div class="heatmap-scroll">'+head+rows+'</div>';
      if(!cache.selectedSession&&data.sessions[0]){cache.selectedSession=data.sessions[0].session_date;void loadQuality(cache.selectedSession);}
      if(job.running)setTimeout(()=>{if(activeTab==="coverage"&&!document.hidden)void loadCoverage();},4000);
    } catch(error) { box.innerHTML='<div class="datahub-empty">Không tải được độ phủ: '+esc(error.message)+'.</div>'; }
  }
  async function loadQuality(session) {
    const box=q("#dh-quality-detail");if(!box)return;
    box.innerHTML='<strong>Đang tải chất lượng phiên '+esc(session)+'…</strong>';
    try {
      const data=await api("/api/meta/quality?session="+encodeURIComponent(session));
      if(data.status!=="ready"){box.innerHTML='<strong>Chất lượng phiên '+esc(session)+' chưa được tổng hợp</strong><p>'+esc(data.message||"Chưa có dữ liệu được tính trước.")+' Dữ liệu không được quét trực tiếp khi mở tab.</p>';return;}
      const reasons=data.reason_counts||{};const reasonNames={auction:"Đấu giá",one_sided_limit:"Một phía chạm trần/sàn",crossed:"Giá mua vượt giá bán",missing_quote:"Thiếu báo giá tốt nhất",off_tick:"Sai bước giá",other:"Lý do khác"};
      const invalid=Number(data.invalid_records||0);const bars=Object.entries(reasons).map(([key,value])=>'<div class="quality-reason"><span>'+esc(reasonNames[key]||key)+'</span><i><b style="width:'+(invalid?Math.min(100,Number(value)/invalid*100):0)+'%"></b></i><strong>'+fmt(value,0)+'</strong></div>').join("");
      const rate=data.valid_rate==null?"—":fmt(data.valid_rate*100)+"%";
      const ohlc=Number(data.ohlc_expected||0)?fmt(data.ohlc_symbols,0)+"/"+fmt(data.ohlc_expected,0)+" mã":"Chưa tổng hợp";
      const runItems=(data.runs||[]).map(run=>'<li>'+esc(stamp(run.started_at))+' · '+esc(run.status)+' · '+esc(run.last_error||"không có lỗi được ghi nhận")+'</li>').join("");
      box.innerHTML='<div class="quality-header"><strong>Chất lượng phiên '+esc(session)+'</strong><span>'+esc(rate)+' hợp lệ · '+fmt(data.total_records,0)+' bản ghi</span></div><div class="quality-kpis"><span>Bản ghi hợp lệ <b>'+fmt(data.valid_records,0)+'</b></span><span>Bản ghi bị loại <b>'+fmt(invalid,0)+'</b></span><span>Bản tin trùng <b>'+fmt(data.duplicate_records,0)+'</b></span><span>Đồng bộ OHLC <b>'+esc(ohlc)+'</b></span></div><div class="quality-reasons"><b>Lý do loại · tổng bằng số bản ghi bị loại'+(data.reason_counts_reconciled?"":" · cần đối soát")+'</b>'+bars+'</div><details class="quality-runs"><summary>Lượt thu thập và nguyên nhân dừng</summary><ul>'+ (runItems||"<li>Không có lượt thu thập cho phiên này.</li>")+'</ul></details><p class="datahub-hint">Tỷ lệ chỉ mô tả dữ liệu SSI đã lưu; bản tin trùng được đếm riêng. OHLC chậm được tính so với số mã cổ phiếu đang niêm yết.</p>';
    } catch(error) { box.innerHTML='<strong>Không tải được chất lượng phiên.</strong><p>'+esc(error.message)+'</p>'; }
  }
  async function loadFormulas() {
    if(!cache.formulas){try{cache.formulas=(await api("/api/meta/formulas")).formulas||[];}catch(error){q("#dh-formula-detail").textContent="Không tải được danh mục công thức: "+error.message;return;}}
    q("#dh-formula-list").innerHTML=cache.formulas.map(item=>'<button type="button" data-formula="'+esc(item.id)+'">'+esc(item.name)+'</button>').join("");
    renderFormula(cache.formulas[0]?.id);
  }
  function renderFormula(id) {
    const item=(cache.formulas||[]).find(formula=>formula.id===id);if(!item)return;
    qa("#dh-formula-list button").forEach(button=>{if(button.dataset.formula===id)button.setAttribute("aria-current","true");else button.removeAttribute("aria-current");});
    let body='<span class="datahub-chip">'+esc(item.name)+'</span><div class="formula-expression">'+esc(item.formula)+'</div><h3>Ý nghĩa</h3><p>'+esc(item.meaning)+'</p><h3>Giới hạn</h3><p>'+esc(item.limit)+'</p>';
    if(id==="mid"||id==="spread") body+='<h3>Máy tính minh họa</h3><div class="formula-inputs"><label>Giá mua mức 1<input type="number" step="any" data-calc="bid" value="10000"></label><label>Giá bán mức 1<input type="number" step="any" data-calc="ask" value="10050"></label></div><output id="dh-calc-result">—</output><small>Ví dụ giả định; không phải báo giá hiện hành.</small>';
    else if(id==="imbalance") body+='<h3>Máy tính minh họa</h3><div class="formula-inputs"><label>Tổng khối lượng mua<input type="number" step="any" data-calc="bidQty" value="3000"></label><label>Tổng khối lượng bán<input type="number" step="any" data-calc="askQty" value="2700"></label></div><output id="dh-calc-result">—</output><small>Ví dụ giả định; nếu tổng khối lượng bằng 0 thì kết quả không khả dụng.</small>';
    else body+='<h3>Ví dụ số</h3><div class="example-book"><span>Bán: 800 cp × 10.050 đ; 1.000 cp × 10.100 đ; 900 cp × 10.150 đ</span><span>Mua: 1.000 cp × 10.000 đ; 1.200 cp × 9.950 đ; 800 cp × 9.900 đ</span><strong>'+ (id==="depth"?"Giá trị độ sâu mua 29.860.000 đ · bán 27.275.000 đ":"Mua 1.000 cp: giá vốn bình quân 10.060 đ/cp; trượt giá khoảng 34,9 bps so với giá giữa 10.025 đ.")+'</strong><button type="button" class="button button-secondary" data-route="watchlist">Mở Danh mục của tôi</button><small>Ví dụ minh họa, không phải báo giá SSI.</small></div>';
    q("#dh-formula-detail").innerHTML=body;calculateExample();
  }
  function calculateExample() {
    const output=q("#dh-calc-result");if(!output)return;
    const value=id=>Number(q('[data-calc="'+id+'"]')?.value);
    const formula=q("#dh-formula-list [aria-current=true]")?.dataset.formula;
    if(formula==="mid"||formula==="spread"){
      const bid=value("bid"),ask=value("ask");if(!(bid>0&&ask>=bid)){output.textContent="Giá nhập không hợp lệ.";return;}
      const mid=(bid+ask)/2;output.textContent=formula==="mid"?"Giá giữa: "+fmt(mid,2)+" đồng/cổ phiếu":"Chênh lệch: "+fmt((ask-bid)/mid*10000,2)+" điểm cơ bản";
    } else if(formula==="imbalance"){
      const bid=value("bidQty"),ask=value("askQty"),sum=bid+ask;output.textContent=sum>0?"Mất cân bằng: "+fmt((bid-ask)/sum,4)+" (từ −1 đến +1)":"Không khả dụng khi tổng khối lượng bằng 0.";
    }
  }
  async function loadParameters() {
    if(cache.parameters)return;
    try {
      const pair=await Promise.all([api("/api/meta/parameters"),api("/api/meta/validation")]);const params=pair[0],validation=pair[1];cache.parameters={params,validation};
      q("#dh-parameters").innerHTML=params.parameters.map(item=>'<div class="parameter-row"><b>'+esc(item.name)+'</b><span>'+esc(item.value)+' '+esc(item.unit)+'</span><small>'+esc(item.detail)+' · '+esc(item.kind)+'</small></div>').join("");
      q("#dh-validations").innerHTML=validation.validations.map(item=>'<article><b>'+esc(item.name)+'</b><span>'+esc(item.status)+'</span><p>'+esc(item.result)+'</p></article>').join("");
      q("#dh-schedules").innerHTML=Object.entries(params.exchange_schedules).map(([board,windows])=>'<p><b>'+esc(board)+'</b> · '+windows.map(win=>esc(win.bat_dau)+"–"+esc(win.ket_thuc)+" "+esc(win.trang_thai==="IN_SESSION"?(win.pha||"liên tục"):win.trang_thai)).join(" · ")+'</p>').join("");
    } catch(error){q("#dh-parameters").innerHTML='<p class="datahub-empty">Không tải được cấu hình: '+esc(error.message)+'</p>';}
  }
  async function loadLimits() {
    if(cache.method)return;
    try {
      const data=await api("/api/methodology");cache.method=data;
      q("#dh-limitations").innerHTML=(data.limitations||[]).map(item=>"<li>"+esc(item)+"</li>").join("");
      q("#dh-references").innerHTML=(data.references||[]).map(item=>'<article><b>'+esc(item.citation)+'</b><small>'+(item.doi?"DOI: "+esc(item.doi):"")+'</small><p>'+esc(item.relevance)+'</p></article>').join("");
      q("#dh-version-note").textContent="Ứng dụng cục bộ · mã nguồn hiện tại · dữ liệu SSI. Phiên bản phát hành chưa được gắn nhãn.";
    } catch(error){q("#dh-limitations").innerHTML="<li>Không tải được giới hạn và nguồn: "+esc(error.message)+"</li>";}
  }
  document.addEventListener("DOMContentLoaded",init,{once:true});
  if(document.readyState!=="loading")init();
})();
