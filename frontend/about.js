(() => {
  const root = document.querySelector("#about-content");
  if (!root) return;

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  const reduceMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  let loaded = false;
  let loadedAt = 0;
  let aboutCopy = null;
  let interactionsBound = false;

  async function fetchOptional(url, timeoutMs = 4000) {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
    try { return await fetch(url, { signal: controller.signal }); }
    finally { window.clearTimeout(timeout); }
  }

  function pageLink(item, extraClass = "") {
    const target = String(item.target || "about");
    const href = target.startsWith("#") ? target : `#${target}`;
    return `<a class="${extraClass}" href="${esc(href)}" data-about-route="${esc(target)}">${esc(item.label)}</a>`;
  }

  function formatCounter(value) {
    return Number(value).toLocaleString("vi-VN", { maximumFractionDigits: 1 });
  }

  function renderBookDemo(content) {
    const art = content.illustration || {};
    const ask = art.ask_levels || [];
    const bid = art.bid_levels || [];
    const rows = (levels, side) => levels.map((value, index) => `<div class="about-book-level about-book-level-${side}"><span class="about-book-price">${esc(value)}</span><span class="about-book-rail"><span class="about-book-bar about-book-bar-${side}" style="--bar:${[88,68,46][index % 3]}%"></span></span></div>`).join("");
    return `<figure class="about-book-demo" aria-label="${esc(art.aria_label)}">
      <figcaption class="about-book-caption"><span>${esc(art.label)}</span><span class="about-book-sell-label">${esc(art.ask_label)}</span><span class="about-book-buy-label">${esc(art.bid_label)}</span></figcaption>
      <div class="about-book-plot" role="img" aria-label="${esc(art.aria_label)}">
        <span class="about-book-path" aria-hidden="true"><i class="about-book-traveler"></i></span>
        <div class="about-book-asks">${rows(ask, "sell")}</div>
        <div class="about-book-mid"><span>${esc(art.mid_label)}</span><strong>${esc(art.mid_value)}</strong></div>
        <div class="about-book-bids">${rows(bid, "buy")}</div>
      </div>
      <p class="about-book-order-note">${esc(art.order_note)}</p>
      <p class="about-book-disclaimer">${esc(art.disclaimer)}</p>
    </figure>`;
  }

  async function loadAbout() {
    if (loaded && Date.now() - loadedAt < 600000) return;
    if (!loaded) root.replaceChildren();
    try {
      const [contentResponse, statsResponse, validationResponse] = await Promise.all([
        fetch("/content/about.json"),
        fetchOptional("/api/about/stats").catch(() => null),
        fetchOptional("/api/meta/validation").catch(() => null)
      ]);
      if (!contentResponse.ok) throw new Error("content-unavailable");
      const content = await contentResponse.json();
      aboutCopy = content;
      const labels = content.labels || {};
      const stats = statsResponse?.ok ? await statsResponse.json().catch(() => ({})) : {};
      const validation = validationResponse?.ok ? await validationResponse.json().catch(() => ({})) : {};
      const hero = content.hero || {};
      const title = String(hero.title || "");
      const highlight = String(hero.highlight || "");
      const titleHtml = highlight && title.includes(highlight)
        ? esc(title).replace(esc(highlight), `<span class="about-highlight">${esc(highlight)}</span>`)
        : esc(title);

      const statFields = [
        ["symbols_tracked", labels.stats_symbols, (v) => formatCounter(v), ""],
        ["sessions_collected", labels.stats_sessions, (v) => formatCounter(v), ""],
        ["orderbook_records", labels.stats_records, (v) => formatCounter(v), ""],
        ["last_session_coverage_pct", labels.stats_coverage, (v) => `${formatCounter(v)}%`, stats.last_session_date || ""]
      ].filter(([key]) => Number.isFinite(Number(stats[key])) && stats[key] !== null && stats[key] !== "");
      const statsSection = statFields.length ? `<section id="about-section-stats" class="about-section about-stats-section" data-about-reveal aria-labelledby="about-stats-title">
        <h2 id="about-stats-title" class="visually-hidden">${esc(labels.stats_aria)}</h2>
        <div class="about-stats" aria-label="${esc(labels.stats_aria)}">${statFields.map(([key, label, format, note]) => `<article class="about-stat"><strong data-about-count="${Number(stats[key])}" data-about-count-unit="${key === "last_session_coverage_pct" ? "%" : ""}">${esc(format(stats[key]))}${key === "last_session_coverage_pct" ? "%" : ""}</strong><span>${esc(label)}</span>${note ? `<small>${esc(note)}</small>` : ""}</article>`).join("")}</div>
      </section>` : "";
      const problemCards = (content.problems || []).slice(0, 3).map((item) => `<article class="about-card" data-about-reveal><h3>${esc(item.title)}</h3><p>${esc(item.text)}</p></article>`).join("");
      const dimensionTabs = (content.dimensions || []).slice(0, 4).map((item, index) => `<button type="button" class="about-dimension" id="about-dimension-tab-${index}" role="tab" aria-controls="about-dimension-panel-${index}" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-about-dimension="${index}"><strong>${esc(item.name)}</strong><span>${esc(item.question)}</span></button>`).join("");
      const dimensionPanels = (content.dimensions || []).slice(0, 4).map((item, index) => `<article class="about-dimension-detail" id="about-dimension-panel-${index}" role="tabpanel" aria-labelledby="about-dimension-tab-${index}" tabindex="0" data-about-detail="${index}" ${index ? "hidden" : ""}><h3>${esc(item.name)}</h3><p><strong>${esc(item.metric)}</strong></p><p>${esc(item.example)}</p><a class="about-inline-link" href="#${esc(item.link)}" data-about-route="${esc(item.link)}">${esc(labels.view_related)}</a></article>`).join("");
      const steps = (content.steps || []).slice(0, 3).map((item, index) => `<article class="about-card about-step-card" data-about-reveal><span class="about-step-number">${String(index + 1).padStart(2, "0")}</span><h3>${esc(item.title)}</h3><p>${esc(item.text)}</p><a class="about-inline-link" href="#${esc(item.target)}" data-about-route="${esc(item.target)}">${esc(labels.related_link)}</a></article>`).join("");
      const faq = (content.faq || []).map((item) => `<details class="about-faq-item"><summary>${esc(item.q)}</summary><p>${esc(item.a)}</p></details>`).join("");
      const trust = (content.trust || []).slice(0, 4).map((item) => `<article class="about-card" data-about-reveal><strong class="about-card-emphasis">${esc(item.emphasis)}</strong><h3>${esc(item.title)}</h3><p>${esc(item.text)}</p></article>`).join("");
      const tech = (content.tech || []).map((item) => `<span class="about-chip"><strong>${esc(item.name)}</strong><span>${esc(item.role)}</span></span>`).join("");

      const milestones = content.milestones?.tab || [];
      const timeline = milestones.length
        ? `<div class="about-timeline-tabs" role="tablist" aria-label="${esc(labels.story_tab_aria)}">${milestones.map((item, index) => `<button type="button" id="about-story-tab-${index}" role="tab" aria-controls="about-story-panel-${index}" aria-selected="${index === 0}" tabindex="${index === 0 ? 0 : -1}" data-about-story-tab="${index}">${esc(item.title)}</button>`).join("")}</div><div class="about-timeline-panels">${milestones.map((item, index) => `<article id="about-story-panel-${index}" role="tabpanel" aria-labelledby="about-story-tab-${index}" tabindex="0" data-about-story-panel="${index}" ${index ? "hidden" : ""}><time>${esc(item.date)}</time><h3>${esc(item.title)}</h3><p>${esc(item.text)}</p></article>`).join("")}</div>`
        : `<p class="about-empty-note">${esc(labels.no_milestones)}</p>`;
      const changelog = (content.changelog || []).length
        ? `<ul class="about-changelog">${content.changelog.map((item) => `<li><time>${esc(item.date)}</time><strong>${esc(item.title)}</strong><span>${esc(item.text)}</span></li>`).join("")}</ul>`
        : `<p class="about-empty-note">${esc(labels.no_changelog)}</p>`;
      const validationItems = (validation.validations || []).map((item) => `<li><strong>${esc(item.name)}</strong><span>${esc(item.status)}</span><p>${esc(item.result)}</p></li>`).join("");
      const limitationItems = (content.limitations || []).map((item) => `<li>${esc(item)}</li>`).join("");
      const team = content.team || {};
      const members = (team.members || []).filter(Boolean).map(esc).join(", ");
      const contactLinks = [
        team.email && `<a href="mailto:${esc(team.email)}">${esc(team.email)}</a>`,
        team.linkedin && `<a href="${esc(team.linkedin)}" target="_blank" rel="noreferrer">${esc(labels.contact_linkedin)}</a>`
      ].filter(Boolean).join(" · ");
      const navSections = [
        ["about-section-hero", labels.nav_hero], ["about-section-stats", labels.nav_stats, statsSection],
        ["about-section-problems", labels.nav_problems], ["about-section-dimensions", labels.nav_dimensions],
        ["about-section-steps", labels.nav_steps], ["about-section-trust", labels.nav_trust],
        ["about-section-tech", labels.nav_tech], ["about-section-story", labels.nav_story],
        ["about-section-validation", labels.nav_validation], ["about-section-cta", labels.nav_cta]
      ].filter(([, , required]) => required !== "").map(([id, label]) => `<a class="about-section-dot" href="#${id}" data-about-dot="${id}" aria-label="${esc(label)}" title="${esc(label)}"><span aria-hidden="true"></span></a>`).join("");
      const cta = content.call_to_action || {};

      root.innerHTML = `<nav class="about-section-dots" aria-label="${esc(labels.nav_aria)}">${navSections}</nav>
        <section id="about-section-hero" class="about-hero-grid" aria-labelledby="about-title">
          <div class="about-hero-copy"><p class="eyebrow">${esc(hero.eyebrow)}</p><h1 id="about-title">${titleHtml}</h1><p class="about-hero-subtitle">${esc(hero.subtitle)}</p><div class="about-actions">${(hero.ctas || []).map((item, index) => pageLink(item, index === 0 ? "button button-primary" : "button button-secondary")).join("")}</div></div>
          <div class="about-hero-art">${renderBookDemo(content)}</div>
        </section>
        ${statsSection}
        <section id="about-section-problems" class="about-section" aria-labelledby="about-problems-title"><header class="about-section-heading"><p class="eyebrow">${esc(labels.problems_eyebrow)}</p><h2 id="about-problems-title">${esc(labels.problems_heading)}</h2><p>${esc(labels.problems_subtitle)}</p></header><div class="about-grid about-grid-3">${problemCards}</div></section>
        <section id="about-section-dimensions" class="about-section" aria-labelledby="about-dimensions-title"><header class="about-section-heading"><p class="eyebrow">${esc(labels.dimensions_eyebrow)}</p><h2 id="about-dimensions-title">${esc(labels.dimensions_heading)}</h2><p>${esc(labels.dimensions_subtitle)}</p></header><div class="about-dimension-tabs" role="tablist" aria-label="${esc(labels.dimension_tabs_aria)}">${dimensionTabs}</div><div class="about-dimension-panels">${dimensionPanels}</div></section>
        <section id="about-section-steps" class="about-section" aria-labelledby="about-steps-title"><header class="about-section-heading"><p class="eyebrow">${esc(labels.steps_eyebrow)}</p><h2 id="about-steps-title">${esc(labels.steps_heading)}</h2></header><div class="about-grid about-grid-3">${steps}</div><div class="about-faq"><h3>${esc(labels.faq_heading)}</h3>${faq}<button type="button" class="about-inline-link" data-about-route="tour">${esc(labels.start_tour)}</button></div></section>
        <section id="about-section-trust" class="about-section" aria-labelledby="about-trust-title"><header class="about-section-heading"><p class="eyebrow">${esc(labels.trust_eyebrow)}</p><h2 id="about-trust-title">${esc(labels.trust_heading)}</h2><p>${esc(labels.trust_subtitle)}</p></header><div class="about-grid about-grid-4">${trust}</div></section>
        <section id="about-section-tech" class="about-section" aria-labelledby="about-tech-title"><header class="about-section-heading"><p class="eyebrow">${esc(labels.tech_eyebrow)}</p><h2 id="about-tech-title">${esc(labels.tech_heading)}</h2><p>${esc(labels.tech_subtitle)}</p></header><div class="about-tech">${tech}</div><a class="about-inline-link" href="#methodology" data-about-route="methodology">${esc(labels.methodology_link)}</a></section>
        <section id="about-section-story" class="about-section" aria-labelledby="about-story-title"><header class="about-section-heading"><p class="eyebrow">${esc(labels.story_eyebrow)}</p><h2 id="about-story-title">${esc(labels.timeline_heading)}</h2></header>${timeline}<div class="about-changelog-wrap"><h3>${esc(labels.changelog_heading)}</h3>${changelog}</div></section>
        <section id="about-section-validation" class="about-section" aria-labelledby="about-validation-title"><header class="about-section-heading"><p class="eyebrow">${esc(labels.validation_eyebrow)}</p><h2 id="about-validation-title">${esc(labels.validation_heading)}</h2><p>${esc(labels.validation_subtitle)}</p></header>${validationItems ? `<ul class="about-validation-list">${validationItems}</ul>` : `<p class="about-empty-note">${esc(labels.validation_unavailable)}</p>`}<div class="about-limitations"><h3>${esc(labels.limitations_heading)}</h3><ul>${limitationItems}</ul></div></section>
        <section id="about-section-cta" class="about-cta" aria-labelledby="about-cta-title"><p class="eyebrow">${esc(labels.cta_eyebrow)}</p><h2 id="about-cta-title">${esc(cta.title)}</h2><p>${esc(cta.text)}</p><div class="about-actions">${(cta.ctas || []).map((item) => pageLink(item, "button button-secondary")).join("")}</div><div class="about-contact"><h3>${esc(labels.contact_heading)}</h3>${members ? `<p><strong>${esc(labels.creator_prefix)}</strong> ${members}</p>` : ""}<p>${contactLinks || esc(labels.no_contact)}</p>${team.course ? `<p><strong>${esc(labels.course_label)}:</strong> ${esc(team.course)}</p>` : ""}${team.supervisor ? `<p><strong>${esc(labels.supervisor_label)}:</strong> ${esc(team.supervisor)}</p>` : ""}</div><p class="about-disclaimer">${esc(content.disclaimer || "")}</p></section>`;

      bindPageInteractions(content, labels);
      loaded = true;
      loadedAt = Date.now();
      revealPage();
      animateCounters();
      observeSectionDots();
      restoreAboutAnchor();
    } catch (_) {
      const message = aboutCopy?.labels?.load_error;
      if (!loaded) root.innerHTML = message ? `<p class="about-load-error" role="status">${esc(message)}</p>` : "";
    }
  }

  function bindPageInteractions(content) {
    if (interactionsBound) return;
    interactionsBound = true;
    root.addEventListener("click", (event) => {
      const routeLink = event.target.closest("[data-about-route]");
      if (routeLink) {
        const target = routeLink.dataset.aboutRoute;
        if (target?.startsWith("#about-section-")) {
          event.preventDefault();
          history.replaceState(null, "", `${location.pathname}${location.search}${target}`);
          scrollToTarget(target.slice(1));
        } else if (target === "tour") {
          event.preventDefault();
          window.startProductTour?.({ force: true });
        } else if (typeof window.setRoute === "function") {
          event.preventDefault();
          window.setRoute(target);
        }
      }

      const dimension = event.target.closest("[data-about-dimension]");
      if (dimension) activateTab(dimension, "[data-about-dimension]", "[data-about-detail]", "data-about-detail");

      const storyTab = event.target.closest("[data-about-story-tab]");
      if (storyTab) activateTab(storyTab, "[data-about-story-tab]", "[data-about-story-panel]", "data-about-story-panel");
    });

    root.addEventListener("keydown", (event) => {
      const tab = event.target.closest('[role="tab"]');
      if (!tab) return;
      const selector = tab.matches("[data-about-dimension]") ? "[data-about-dimension]" : "[data-about-story-tab]";
      const tabs = [...root.querySelectorAll(selector)];
      if (!tabs.length) return;
      let next = tabs.indexOf(tab);
      if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (next + 1) % tabs.length;
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (next - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = tabs.length - 1;
      else return;
      event.preventDefault();
      tabs[next].focus();
      tabs[next].click();
    });
  }

  function activateTab(selected, tabSelector, panelSelector, panelDataAttribute) {
    const tabs = [...root.querySelectorAll(tabSelector)];
    const key = tabSelector === "[data-about-dimension]" ? selected.dataset.aboutDimension : selected.dataset.aboutStoryTab;
    const panelKey = panelDataAttribute.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
    tabs.forEach((tab) => {
      const active = tab === selected;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    root.querySelectorAll(panelSelector).forEach((panel) => { panel.hidden = panel.dataset[panelKey] !== key; });
  }

  function scrollToTarget(id) {
    document.getElementById(id)?.scrollIntoView({ behavior: reduceMotion() ? "auto" : "smooth", block: "start" });
  }

  function restoreAboutAnchor() {
    if (!location.hash.startsWith("#about-section-")) return;
    const id = decodeURIComponent(location.hash.slice(1));
    window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "auto", block: "start" }), 0);
  }

  function revealPage() {
    const elements = root.querySelectorAll("[data-about-reveal], #about-section-stats");
    if (reduceMotion() || !("IntersectionObserver" in window)) {
      elements.forEach((element) => element.classList.add("about-revealed"));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("about-revealed");
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.12 });
    elements.forEach((element) => { element.classList.add("about-reveal"); observer.observe(element); });
  }

  function animateCounters() {
    const counters = root.querySelectorAll("[data-about-count]");
    if (!counters.length) return;
    const renderFinal = (node) => {
      const value = Number(node.dataset.aboutCount);
      node.textContent = `${formatCounter(value)}${node.dataset.aboutCountUnit || ""}`;
    };
    if (reduceMotion() || !("IntersectionObserver" in window)) { counters.forEach(renderFinal); return; }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        const node = entry.target;
        const end = Number(node.dataset.aboutCount);
        const start = performance.now();
        const duration = 1200;
        const tick = (now) => {
          const progress = Math.min(1, (now - start) / duration);
          const eased = 1 - (1 - progress) ** 3;
          node.textContent = `${formatCounter(end * eased)}${node.dataset.aboutCountUnit || ""}`;
          if (progress < 1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    }, { threshold: 0.35 });
    counters.forEach((node) => observer.observe(node));
  }

  function observeSectionDots() {
    const links = [...root.querySelectorAll("[data-about-dot]")];
    if (!links.length) return;
    const setActive = (id) => links.forEach((link) => {
      if (link.dataset.aboutDot === id) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
    if (!("IntersectionObserver" in window)) { setActive(links[0].dataset.aboutDot); return; }
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (visible) setActive(visible.target.id);
    }, { rootMargin: "-35% 0px -45% 0px", threshold: [0.05, 0.25, 0.5] });
    links.forEach((link) => {
      const target = document.getElementById(link.dataset.aboutDot);
      if (target) observer.observe(target);
      link.addEventListener("click", (event) => {
        event.preventDefault();
        const id = link.dataset.aboutDot;
        history.replaceState(null, "", `${location.pathname}${location.search}#${id}`);
        scrollToTarget(id);
      });
    });
    setActive(links[0].dataset.aboutDot);
  }

  window.loadAbout = loadAbout;
})();
