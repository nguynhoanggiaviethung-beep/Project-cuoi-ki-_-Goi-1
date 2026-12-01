(() => {
  const steps = [
    {route:"overview",selector:"#mode-badge",title:"Trạng thái nguồn và dữ liệu",copy:"Nhãn đầu trang cho biết nguồn và trạng thái hiện tại. Kết nối SSI không tự chứng minh dữ liệu đã được ghi vào cơ sở dữ liệu; hãy đối chiếu mốc nhận, mốc lưu và tuổi dữ liệu. Ngoài phiên, giao diện xem dữ liệu đã lưu gần nhất."},
    {route:"overview",selector:"#overview-history-controls",title:"Lọc sàn và phạm vi phiên",copy:"Chọn sàn và phạm vi OHLC/độ rộng tại đây; cửa sổ 30 hoặc 60 phút được chọn riêng trên từng biểu đồ snapshot. Bộ lọc phiên áp dụng cho các biểu đồ lịch sử liên quan. Đọc mốc phiên và chú thích trên từng khối trước khi so sánh."},
    {route:"overview",selector:"#view-overview .market-liquidity-panel",title:"Thanh khoản và độ sâu thị trường",copy:"Thanh khoản thị trường lấy giá trị khớp từ TradeMessage và so với các phiên tham chiếu cùng thời điểm; chọn sàn trong chính biểu đồ. Biểu đồ độ sâu bên cạnh dùng ba mức giá đầu đang niêm yết, không phải toàn bộ sổ lệnh và không đảm bảo khớp."},
    {route:"overview",selector:"#view-overview #overview-ranking",title:"Đọc bảng top trên Tổng quan",copy:"Khối này xếp spread thấp trong cửa sổ đang chọn. Mỗi mã cần tối thiểu 30 bar một phút hợp lệ và 200 snapshot. Đầu phiên hoặc khi thiếu dữ liệu, khối có thể chưa có mã đủ điều kiện; đó là trạng thái thiếu mẫu. Chọn Xem tất cả để mở bộ lọc xếp hạng đầy đủ."},
    {route:"watchlist",selector:"#view-watchlist .watchlist-panel-heading",title:"Danh mục được lưu trên máy",copy:"Thêm mã vào danh sách để xem giá OHLC gần nhất, spread, độ sâu, cảnh báo và ghi chú. Các tab Theo dõi, Chi phí lệnh và Vị thế phục vụ các việc khác nhau; vị thế do bạn nhập, còn mô phỏng chi phí dùng snapshot SSI đã lưu. Không có lệnh nào được gửi."},
    {route:"detail",selector:"#detail-symbol-search",activate:"#detail-tab-summary",title:"Mở chi tiết một cổ phiếu",copy:"Tìm theo mã hoặc tên doanh nghiệp rồi chọn kết quả. Tab Tổng quan gom thông tin doanh nghiệp và các chỉ số tại mốc dữ liệu đang có. Nếu quote không đủ hoặc đã cũ, hãy xem nhãn trạng thái thay vì coi dấu gạch ngang là giá trị bằng không."},
    {route:"detail",selector:"#detail-tab-charts",activate:"#detail-tab-charts",title:"Biểu đồ thanh khoản theo mã",copy:"Tab này có biểu đồ spread và độ sâu từ quote/bar SSI đã lưu. Bộ chọn khoảng thời gian áp dụng chung cho cả hai biểu đồ. OHLC ngày chỉ có giá và khối lượng, không thể dùng để dựng lại lịch sử sổ lệnh."},
    {route:"detail",selector:"#detail-tab-book",activate:"#detail-tab-book",title:"Sổ lệnh và mô phỏng tĩnh",copy:"Sổ lệnh hiển thị các mức giá/khối lượng SSI đang có. Mô phỏng đi qua tối đa ba mức được hiển thị để ước tính giá trị và trượt giá; đây là phép tính trên snapshot, không gửi lệnh và không đảm bảo giao dịch thực tế sẽ khớp."},
    {route:"detail",selector:"#detail-tab-history",activate:"#detail-tab-history",title:"Lịch sử giá và cảnh báo của mã",copy:"Tab Lịch sử & cảnh báo chứa OHLC ngày đã lưu và cảnh báo của mã đang chọn. Mục Cảnh báo trên thanh điều hướng cũng mở tab này. Baseline cảnh báo cần tối thiểu 10 phiên SSI trước đó và 120 bar sổ lệnh hợp lệ; OHLC ngày không thay thế được dữ liệu này."},
    {route:"rankings",selector:"#view-rankings .ranking-controls",title:"Lọc trang Xếp hạng",copy:"Chọn cửa sổ, sàn, mã tìm kiếm và số dòng; các tab đổi giữa spread thấp, độ sâu cao, spread nới rộng và độ sâu suy giảm. Mã chỉ xuất hiện khi đủ bar hợp lệ theo ngưỡng tối thiểu; khoảng trống đầu phiên không được tự điền."},
    {route:"methodology",selector:"#dh-panel-coverage .datahub-panel-heading",activate:"#dh-tab-coverage",title:"Kiểm tra độ phủ và phương pháp",copy:"Trang Dữ liệu & phương pháp có các tab Luồng dữ liệu, Độ phủ và chất lượng, Công thức, Tham số và kiểm chứng, Hạn chế và nguồn. Dùng mốc phiên, số mẫu và lý do loại để hiểu vì sao một chỉ số hoặc xếp hạng chưa xuất hiện."},
    {route:"about",selector:"#about-section-hero",title:"Giới thiệu về dự án",copy:"Trang này giải thích mục tiêu, cách sử dụng, nguồn dữ liệu và giới hạn của hệ thống. Các số liệu chỉ hiện khi có dữ liệu API; phần liên hệ và tuyên bố học thuật nằm ở cuối trang."}
  ];
  const root=document.querySelector("#product-tour");
  if(!root)return;
  const card=root.querySelector(".product-tour-card"),title=root.querySelector("#product-tour-title"),copy=root.querySelector("#product-tour-copy"),count=root.querySelector("#product-tour-count");
  const back=root.querySelector("#product-tour-back"),next=root.querySelector("#product-tour-next"),skip=root.querySelector("#product-tour-skip");
  const shades=Object.fromEntries([...root.querySelectorAll("[data-tour-shade]")].map(node=>[node.dataset.tourShade,node]));
  let index=0,target=null,originRoute="overview",layoutFrame=0,stepRun=0,targetMissing=false;
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
  const visible=node=>Boolean(node&&node.isConnected&&node.getClientRects().length&&!node.closest('[hidden]'));
  async function waitForTarget(selector,timeout=7000){
    const until=Date.now()+timeout;
    while(Date.now()<until){const node=document.querySelector(selector);if(visible(node))return node;await wait(100);}
    const node=document.querySelector(selector);return visible(node)?node:null;
  }

  function layout(){
    cancelAnimationFrame(layoutFrame);
    layoutFrame=requestAnimationFrame(()=>{
      const pad=9,w=window.innerWidth,h=window.innerHeight;
      if(!target||!target.isConnected){
        shades.top.style.cssText=`left:0;top:0;width:${w}px;height:${h}px`;
        shades.right.style.cssText="left:0;top:0;width:0;height:0";
        shades.bottom.style.cssText="left:0;top:0;width:0;height:0";
        shades.left.style.cssText="left:0;top:0;width:0;height:0";
        card.style.left="50%";card.style.top="50%";card.style.transform="translate(-50%,-50%)";
        return;
      }
      const rect=target.getBoundingClientRect(),x=clamp(rect.left-pad,0,w),y=clamp(rect.top-pad,0,h),right=clamp(rect.right+pad,0,w),bottom=clamp(rect.bottom+pad,0,h);
      shades.top.style.cssText=`left:0;top:0;width:${w}px;height:${y}px`;
      shades.left.style.cssText=`left:0;top:${y}px;width:${x}px;height:${Math.max(0,bottom-y)}px`;
      shades.right.style.cssText=`left:${right}px;top:${y}px;width:${Math.max(0,w-right)}px;height:${Math.max(0,bottom-y)}px`;
      shades.bottom.style.cssText=`left:0;top:${bottom}px;width:${w}px;height:${Math.max(0,h-bottom)}px`;
      const cw=card.offsetWidth,ch=card.offsetHeight,gap=18;
      let left=rect.left+(rect.width-cw)/2,top=rect.bottom+gap,transform="none";
      if(top+ch>h-14)top=rect.top-ch-gap;
      if(top<14){top=clamp(rect.bottom+gap,14,h-ch-14);}
      left=clamp(left,14,w-cw-14);
      card.style.left=`${left}px`;card.style.top=`${top}px`;card.style.transform=transform;
    });
  }

  async function showStep(nextIndex){
    const run=++stepRun;
    index=clamp(nextIndex,0,steps.length-1);
    const step=steps[index];
    if(window.sliRoute!==step.route&&typeof window.setRoute==="function"){
      const loading=Promise.resolve(window.setRoute(step.route)).then(()=>true,()=>false);
      const loaded=await Promise.race([loading,wait(12000).then(()=>false)]);
      if(run!==stepRun)return;
      if(!loaded)await wait(350);
    }
    target?.classList.remove("tour-target-active");
    if(step.activate){const activate=await waitForTarget(step.activate,5000);if(run!==stepRun)return;if(activate){activate.click();await wait(180);}}
    target=await waitForTarget(step.selector,7000);
    if(run!==stepRun)return;
    targetMissing=!target;
    title.textContent=step.title;
    copy.textContent=target?step.copy:`Mục này chưa xuất hiện sau khi chuyển trang. Trang có thể đang tải chậm; bấm “Thử lại” để đợi thêm hoặc “Bỏ qua” để tiếp tục.`;
    count.textContent=`Bước ${index+1}/${steps.length}`;
    back.hidden=index===0;
    next.textContent=targetMissing?"Thử lại":index===steps.length-1?"Hoàn tất ✓":"Tiếp →";
    if(target){target.scrollIntoView({behavior:window.matchMedia?.("(prefers-reduced-motion: reduce)").matches?"auto":"smooth",block:"center",inline:"nearest"});target.classList.add("tour-target-active");}
    root.hidden=false;
    await wait(280);
    if(run!==stepRun)return;
    layout();next.focus({preventScroll:true});
  }

  function finish(skipped=false){
    stepRun++;
    target?.classList.remove("tour-target-active");target=null;
    root.hidden=true;window.productTourActive=false;window.productTourPending=false;
    try{localStorage.setItem("sli-product-tour-done","1");}catch(_){}
    if(window.sliRoute!==originRoute&&typeof window.setRoute==="function")window.setRoute(originRoute);
    window.dispatchEvent(new CustomEvent("sli-product-tour-finished",{detail:{skipped}}));
  }

  async function start(options={}){
    if(window.productTourActive)finish(true);
    let alreadyDone=false;try{alreadyDone=localStorage.getItem("sli-product-tour-done")==="1";}catch(_){}
    if(!options.force&&alreadyDone)return;
    originRoute=window.sliRoute||"overview";
    window.productTourPending=true;window.productTourActive=true;
    root.hidden=false;
    await showStep(0);
  }

  window.startProductTour=start;
  next.addEventListener("click",()=>targetMissing?showStep(index):index===steps.length-1?finish(false):showStep(index+1));
  back.addEventListener("click",()=>showStep(index-1));
  skip.addEventListener("click",()=>finish(true));
  root.querySelectorAll(".tour-shade").forEach(node=>node.addEventListener("click",event=>event.preventDefault()));
  window.addEventListener("resize",layout,{passive:true});
  window.addEventListener("scroll",layout,{passive:true,capture:true});
  document.addEventListener("keydown",event=>{
    if(!window.productTourActive)return;
    if(event.key==="Escape"){event.preventDefault();finish(true);}
    else if(event.key==="ArrowRight"){event.preventDefault();targetMissing?showStep(index):index===steps.length-1?finish(false):showStep(index+1);}
    else if(event.key==="ArrowLeft"&&index>0){event.preventDefault();showStep(index-1);}
  });
})();
