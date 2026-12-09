/* Store front + admin, hash routed, no build step. */
(function () {
  "use strict";

  const app = document.getElementById("app");
  const toastEl = document.getElementById("toast");
  const state = {
    catalog: null,
    admin: null,        // { email }
    adminTab: "orders",
    orders: [],
    orderFilter: "",
    threads: [],
    activeThread: null,
    pollTimer: null,
    knownUnread: 0
  };
  let wiz = null;       // order wizard state
  let lastLookup = null;

  /* ---------------- helpers ---------------- */
  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const num = (n) => new Intl.NumberFormat("en-US").format(Number(n) || 0);
  const money = (n) => num(n) + " " + ((state.catalog && state.catalog.settings.currency) || "ج.م");
  const fmtDate = (iso) =>
    iso ? new Date(iso).toLocaleString("ar-EG-u-nu-latn", { dateStyle: "medium", timeStyle: "short" }) : "";
  const fmtTime = (iso) =>
    iso ? new Date(iso).toLocaleTimeString("ar-EG-u-nu-latn", { hour: "2-digit", minute: "2-digit" }) : "";
  const fmtShort = (iso) =>
    iso
      ? new Date(iso).toLocaleString("ar-EG-u-nu-latn", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
      : "";

  const STATUS = {
    pending_review: { label: "قيد المراجعة", cls: "st-pending_review" },
    paid: { label: "تم تأكيد الدفع", cls: "st-paid" },
    completed: { label: "تم التنفيذ", cls: "st-completed" },
    rejected: { label: "مرفوض", cls: "st-rejected" }
  };

  let toastTimer = null;
  function toast(msg, isErr) {
    toastEl.textContent = msg;
    toastEl.className = "toast" + (isErr ? " err" : "");
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3600);
  }

  function findProduct(id) {
    return (state.catalog.products || []).find((p) => p.id === id) || null;
  }
  function findTier(product, tierId) {
    return (product.tiers || []).find((t) => t.id === tierId) || (product.tiers || [])[0] || null;
  }
  function catOf(product) {
    return (state.catalog.categories || []).find((c) => c.id === product.cat) || { name: "", id: "" };
  }
  function priceFrom(product) {
    const prices = (product.tiers || []).map((t) => Number(t.price) || 0);
    return prices.length ? Math.min.apply(null, prices) : 0;
  }

  async function ensureCatalog() {
    if (state.catalog) return state.catalog;
    state.catalog = await API.getCatalog();
    document.querySelectorAll("[data-cash]").forEach((el) => {
      el.textContent = state.catalog.settings.vodafoneCash;
    });
    return state.catalog;
  }

  function navActive(name) {
    document.querySelectorAll(".nav a[data-nav]").forEach((a) => {
      a.classList.toggle("active", a.dataset.nav === name);
    });
    document.querySelectorAll(".mobile-nav a[data-mnav]").forEach((a) => {
      a.classList.toggle("active", a.dataset.mnav === name);
    });
  }

  /* ---------------- رجوع ---------------- */
  const navStack = [];
  let pendingScroll = null;

  function pushNav(p) {
    if (navStack[navStack.length - 1] !== p) navStack.push(p);
  }

  function goBack() {
    navStack.pop();
    const prev = navStack.pop();
    location.hash = "#" + (prev || "/");
  }

  function addBackBar() {
    const wrap = app.querySelector(".wrap");
    if (!wrap || wrap.querySelector(".back-bar")) return;
    const bar = document.createElement("div");
    bar.className = "back-bar";
    bar.innerHTML =
      '<button type="button" class="btn btn-ghost btn-sm" id="back-btn">' +
        '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        "<span>رجوع</span>" +
      "</button>";
    wrap.insertBefore(bar, wrap.firstChild);
    bar.querySelector("#back-btn").addEventListener("click", goBack);
  }

  function afterRender() {
    if (!pendingScroll) return;
    const id = pendingScroll;
    pendingScroll = null;
    setTimeout(() => {
      const el = document.getElementById(id);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 80);
  }

  function withBack(out) {
    addBackBar();
    afterRender();
    return out;
  }

  /* ---------------- router ---------------- */
  function route() {
    const raw = location.hash.replace(/^#/, "") || "/";
    const [path, query] = raw.split("?");
    const q = new URLSearchParams(query || "");
    const seg = path.split("/").filter(Boolean);

    if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
    pushNav(path);

    ensureCatalog()
      .then(() => {
        if (seg.length === 0) { viewHome(); afterRender(); return; }
        if (seg[0] === "p" && seg[1]) return withBack(viewProduct(seg[1]));
        if (seg[0] === "order" && seg[1]) return withBack(viewOrder(seg[1], seg[2], q));
        if (seg[0] === "status") return withBack(viewStatus(q.get("order") || "", q.get("phone") || ""));
        if (seg[0] === "support") return withBack(viewSupport(q));
        if (seg[0] === "admin") return withBack(viewAdmin(q));
        return viewHome();
      })
      .catch((e) => {
        app.innerHTML = '<div class="wrap" style="padding:60px 20px"><div class="panel"><h2>حصلت مشكلة في تحميل البيانات</h2><p class="sub">' + esc(e.message) + "</p></div></div>";
      });
  }

  /* ---------------- home ---------------- */
  const CAT_ICON = {
    esim: '<path d="M7 3.5h7.5L20 9v11.5H7z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" fill="none"/><rect x="9.6" y="12" width="7.6" height="5.4" rx="1.1" stroke="currentColor" stroke-width="1.4" fill="none"/>',
    mobile: '<path d="M4 20V10M9.3 20V5M14.7 20v-7.5M20 20V8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    private: '<path d="M3 12s3.6-6 9-6 9 6 9 6-3.6 6-9 6-9-6-9-6z" stroke="currentColor" stroke-width="1.5" fill="none"/><circle cx="12" cy="12" r="2.4" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M4.5 19.5 19.5 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
    referral: '<rect x="4" y="9.5" width="16" height="10.5" rx="1.6" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M2.8 9.5h18.4M12 9.5V20" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M12 9.5C9.2 9.5 7.8 8.5 7.8 7c0-1.4 1.1-2.3 2.2-2.3 1.5 0 1.9 1.5 1.9 4.8 0-3.3.4-4.8 1.9-4.8 1.1 0 2.2.9 2.2 2.3 0 1.5-1.4 2.5-4.2 2.5z" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linejoin="round"/>'
  };

  function catIcon(catId) {
    const path = CAT_ICON[catId];
    if (!path) return "";
    return '<span class="cat-icon" aria-hidden="true"><svg viewBox="0 0 24 24">' + path + "</svg></span>";
  }

  function productCard(p) {
    const from = priceFrom(p);
    const badge = p.badge
      ? '<span class="badge' + (from === 0 ? " free" : "") + '">' + esc(p.badge) + "</span>"
      : "";
    return (
      '<article class="card">' +
      '<div class="card-top">' + catIcon(p.cat) + badge + "</div>" +
      "<h3>" + esc(p.name) + "</h3>" +
      '<p class="blurb">' + esc(p.blurb) + "</p>" +
      "<ul>" + (p.features || []).slice(0, 3).map((f) => "<li>" + esc(f) + "</li>").join("") + "</ul>" +
      '<div class="foot">' +
        '<div class="price">' + (from === 0 ? "مجاني" : "من " + money(from)) +
          "<br><small>" + esc((p.tiers || []).length > 1 ? (p.tiers || []).length + " اختيار" : (p.tiers[0] ? p.tiers[0].label : "")) + "</small>" +
        "</div>" +
        '<a class="btn btn-primary btn-sm" href="#/p/' + esc(p.id) + '">اطلب الآن</a>' +
      "</div>" +
      "</article>"
    );
  }

  function viewHome() {
    navActive("home");
    const c = state.catalog;
    const sections = c.categories.map((cat) => {
      const items = c.products.filter((p) => p.cat === cat.id);
      if (!items.length) return "";
      return (
        '<section class="section" id="cat-' + esc(cat.id) + '">' +
        '<div class="section-head"><div><h2>' + esc(cat.name) + "</h2><p>" + esc(cat.desc) + "</p></div>" +
        '<span class="count">' + items.length + " خدمة</span></div>" +
        '<div class="grid">' + items.map(productCard).join("") + "</div>" +
        "</section>"
      );
    }).join("");

    app.innerHTML =
      '<section class="hero"><div class="wrap hero-inner">' +
        '<div class="hero-copy">' +
          '<span class="eyebrow">تفعيل سريع بعد تأكيد الدفع</span>' +
          "<h1>إنترنت <span>أنلميتد</span> بأسعار تنافسية</h1>" +
          '<p class="lead">' + esc(c.settings.tagline) + " اطلب من الموقع، حوّل بفودافون كاش، وابعت صورة التحويل.</p>" +
          '<div class="hero-actions">' +
            '<a class="btn btn-primary" href="#/p/esim-30">اطلب eSIM أنلميتد</a>' +
            '<a class="btn btn-ghost" href="#/status">تتبع طلبك</a>' +
          "</div>" +
        "</div>" +
        '<div class="hero-visual" aria-hidden="true">' +
          '<div class="hv-card">' +
            '<div class="hv-top"><span class="dot"></span> طلب eSIM أنلميتد</div>' +
            '<div class="hv-price">250 <small>ج.م / 30 يوم</small></div>' +
            '<div class="hv-row"><span>الدفع</span><b>فودافون كاش</b></div>' +
            '<div class="hv-row"><span>الرقم</span><b>' + esc(c.settings.vodafoneCash) + "</b></div>" +
            '<div class="hv-steps"><span class="hv-step done">الباقة</span><span class="hv-step done">الإيصال</span><span class="hv-step">التأكيد</span></div>' +
          "</div>" +
          '<div class="hv-float"><span>✓</span> بيتراجع ويتفعل في نفس اليوم</div>' +
        "</div>" +
      "</div></section>" +
      '<div class="wrap">' +
        '<div class="trust-row" style="margin-top:26px">' +
          '<div class="trust"><b>تفعيل سريع</b><span>بعد تأكيد الدفع</span></div>' +
          '<div class="trust"><b>أنلميتد</b><span>من غير حد للسرعة</span></div>' +
          '<div class="trust"><b>4 شبكات</b><span>فودافون، اتصالات، WE، أورانج</span></div>' +
          '<div class="trust"><b>14 ساعة تجربة</b><span>واسترداد كامل للفلوس</span></div>' +
        "</div>" +
        '<div class="cat-chips" id="products">' +
          c.categories.map((cat) => '<button class="chip" data-scroll="cat-' + esc(cat.id) + '">' + esc(cat.name) + "</button>").join("") +
        "</div>" +
      "</div>" +
      '<div class="wrap">' + sections + "</div>" +
      '<div class="wrap section">' +
        '<div class="section-head"><div><h2>إزاي تطلب؟</h2><p>أربع خطوات بسيطة من الموقع.</p></div></div>' +
        '<div class="steps-grid">' +
          '<div class="step-card"><div class="n">1</div><b>اختار الخدمة</b><span>افتح الصفحة واختار الباقة اللي تناسبك.</span></div>' +
          '<div class="step-card"><div class="n">2</div><b>ادفع بفودافون كاش</b><span>حوّل المبلغ على ' + esc(c.settings.vodafoneCash) + ".</span></div>" +
          '<div class="step-card"><div class="n">3</div><b>ابعت الإيصال</b><span>ارفع صورة التحويل في صفحة الطلب.</span></div>' +
          '<div class="step-card"><div class="n">4</div><b>استلم طلبك</b><span>بعد تأكيد الدفع بيتم التفعيل أو إرسال الشريحة.</span></div>' +
        "</div>" +
      "</div>" +
      '<div class="wrap section" style="padding-bottom:56px">' +
        '<div class="section-head"><div><h2>أسئلة شائعة</h2></div></div>' +
        faq("إزاي أعرف إن جهازي بيدعم eSIM؟", "آيفون XS / XR وأحدث بيدعموا eSIM. في أندرويد بيختلف حسب الموديل: اطلب *#06# وشوف لو ظهر رقم EID.") +
        faq("لازم الجهاز يكون مفتوح (Unlocked)؟", "أيوه، الجهاز المقفول على شركة معينة مش بيقبل شريحة eSIM من مصدر تاني.") +
        faq("هل الأنلميتد فيه حد للسرعة أو الاستخدام؟", "لأ، من غير نزول في السرعة ومن غير حد يومي أو سقف طول مدة الباقة.") +
        faq("الدفع بيتم إزاي؟", "الدفع قبل التفعيل بفودافون كاش على " + esc(c.settings.vodafoneCash) + "، وبعد التحويل ارفع صورة الإيصال في صفحة الطلب.") +
        faq("إزاي أسترد فلوسي؟", esc(c.settings.trialNote) + " تواصل مع الدعم من صفحة تتبع الطلب.") +
      "</div>";

    app.querySelectorAll("[data-scroll]").forEach((b) => {
      b.addEventListener("click", () => {
        const el = document.getElementById(b.dataset.scroll);
        if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  function faq(q, a) {
    return "<details class=\"faq\"><summary>" + esc(q) + "</summary><p>" + esc(a) + "</p></details>";
  }

  /* ---------------- product ---------------- */
  function viewProduct(id) {
    const p = findProduct(id);
    if (!p) { location.hash = "#/"; return; }
    navActive("");
    const cat = catOf(p);
    const related = state.catalog.products.filter((x) => x.cat === p.cat && x.id !== p.id).slice(0, 3);

    app.innerHTML =
      '<div class="wrap"><div class="crumbs"><a href="#/">الرئيسية</a> / <span>' + esc(cat.name) + "</span> / <span>" + esc(p.name) + "</span></div>" +
      '<div class="product-layout">' +
        '<div class="product-main">' +
          "<h1>" + esc(p.name) + "</h1>" +
          '<p class="lead">' + esc(p.blurb) + "</p>" +
          '<ul class="feature-list">' + (p.features || []).map((f) => "<li>" + esc(f) + "</li>").join("") + "</ul>" +
          '<div class="note">' + esc(state.catalog.settings.trialNote) + "</div>" +
        "</div>" +
        '<div class="buybox">' +
          "<h3>اختار الباقة</h3>" +
          '<div id="tiers">' +
            (p.tiers || []).map((t, i) =>
              '<label class="tier-option' + (i === 0 ? " selected" : "") + '">' +
                '<input type="radio" name="tier" value="' + esc(t.id) + '"' + (i === 0 ? " checked" : "") + ">" +
                '<span><span class="t-label">' + esc(t.label) + "</span>" +
                  (t.note ? '<span class="t-note">' + esc(t.note) + "</span>" : "") +
                "</span>" +
                '<span class="t-price">' + (Number(t.price) === 0 ? "مجاني" : money(t.price)) + "</span>" +
              "</label>"
            ).join("") +
          "</div>" +
          '<div class="total"><span>الإجمالي</span><b id="total">' + money(findTier(p, null).price) + "</b></div>" +
          '<button class="btn btn-primary btn-block" id="go">اطلب الآن</button>' +
          '<p class="hint">الدفع بفودافون كاش بعد اختيار الباقة، وبعد التحويل ترفع صورة الإيصال.</p>' +
        "</div>" +
      "</div>" +
      (related.length
        ? '<section class="section"><div class="section-head"><div><h2>خدمات تانية في ' + esc(cat.name) + "</h2></div></div>" +
          '<div class="grid">' + related.map(productCard).join("") + "</div></section>"
        : "") +
      '<div style="padding-bottom:50px"></div></div>';

    const totalEl = app.querySelector("#total");
    app.querySelectorAll('input[name="tier"]').forEach((r) => {
      r.addEventListener("change", () => {
        app.querySelectorAll(".tier-option").forEach((o) => o.classList.remove("selected"));
        r.closest(".tier-option").classList.add("selected");
        totalEl.textContent = money(findTier(p, r.value).price);
      });
    });
    app.querySelector("#go").addEventListener("click", () => {
      const sel = app.querySelector('input[name="tier"]:checked');
      location.hash = "#/order/" + p.id + "/" + (sel ? sel.value : p.tiers[0].id);
    });
  }

  /* ---------------- order wizard ---------------- */
  function viewOrder(productId, tierId, q) {
    const p = findProduct(productId);
    if (!p) { location.hash = "#/"; return; }
    navActive("");
    if (!wiz || wiz.productId !== p.id) {
      wiz = {
        productId: p.id,
        tierId: tierId || p.tiers[0].id,
        step: 1,
        name: "", phone: "", extra: "", note: "",
        receipt: null,
        order: null,
        busy: false
      };
    } else if (tierId && wiz.step === 1) {
      wiz.tierId = tierId;
    }
    renderWizard();
  }

  function stepPills(step) {
    const items = [
      { n: 1, t: "الباقة" },
      { n: 2, t: "الدفع والإيصال" },
      { n: 3, t: "التأكيد" }
    ];
    return (
      '<div class="steps">' +
      items.map((it, i) =>
        '<span class="step-pill ' + (step === it.n ? "active" : step > it.n ? "done" : "") + '">' +
        '<span class="num">' + (step > it.n ? "✓" : it.n) + "</span>" + esc(it.t) + "</span>" +
        (i < items.length - 1 ? '<span class="step-line"></span>' : "")
      ).join("") +
      "</div>"
    );
  }

  function summaryHtml(p, tier, withTotal) {
    const rows = [
      ["الخدمة", p.name],
      ["الباقة", tier.label],
      wiz.extra ? [p.ask ? p.ask.label : "تفاصيل", wiz.extra] : null,
      wiz.phone ? ["رقم التواصل", wiz.phone] : null
    ].filter(Boolean);
    return (
      '<div class="summary">' +
      rows.map((r) => '<div class="row"><span>' + esc(r[0]) + "</span><b>" + esc(r[1]) + "</b></div>").join("") +
      (withTotal !== false
        ? '<div class="row total"><span>الإجمالي</span><b>' + (Number(tier.price) === 0 ? "مجاني" : money(tier.price)) + "</b></div>"
        : "") +
      "</div>"
    );
  }

  function renderWizard() {
    const p = findProduct(wiz.productId);
    const tier = findTier(p, wiz.tierId);
    const free = Number(tier.price) === 0;
    const cash = state.catalog.settings.vodafoneCash;

    let body = "";

    if (wiz.step === 1) {
      body =
        '<div class="panel">' +
          "<h2>راجع طلبك</h2>" +
          '<p class="sub">اختار الباقة، وبعدين اضغط متابعة للدفع.</p>' +
          '<div id="tiers">' +
            (p.tiers || []).map((t) =>
              '<label class="tier-option' + (t.id === tier.id ? " selected" : "") + '">' +
                '<input type="radio" name="tier" value="' + esc(t.id) + '"' + (t.id === tier.id ? " checked" : "") + ">" +
                '<span><span class="t-label">' + esc(t.label) + "</span>" +
                  (t.note ? '<span class="t-note">' + esc(t.note) + "</span>" : "") + "</span>" +
                '<span class="t-price">' + (Number(t.price) === 0 ? "مجاني" : money(t.price)) + "</span>" +
              "</label>"
            ).join("") +
          "</div>" +
          (p.ask
            ? '<div class="field" id="f-extra"><label for="extra">' + esc(p.ask.label) +
              (p.ask.required ? ' <span class="req">*</span>' : " (اختياري)") + "</label>" +
              '<input type="text" id="extra" placeholder="' + esc(p.ask.placeholder || "") + '" value="' + esc(wiz.extra) + '">' +
              '<span class="err">الحقل ده مطلوب</span></div>'
            : "") +
          '<button class="btn btn-primary btn-block" id="next">متابعة للدفع</button>' +
        "</div>";
    }

    if (wiz.step === 2) {
      body =
        '<div class="panel">' +
          "<h2>" + (free ? "بياناتك" : "الدفع بفودافون كاش") + "</h2>" +
          (free
            ? '<p class="sub">الخدمة دي مجانية، محتاجين بس بياناتك عشان نتواصل معاك.</p>'
            : '<p class="sub">حوّل <b>' + money(tier.price) + "</b> على الرقم اللي تحت، وبعدين ارفع صورة التحويل.</p>" +
              '<div class="pay-box">' +
                '<span class="label">رقم فودافون كاش</span>' +
                '<div class="pay-num"><b>' + esc(cash) + '</b><button class="btn btn-ghost btn-sm" id="copy">نسخ</button></div>' +
                '<span style="font-size:12px;color:var(--muted-2)">اكتب رقم الطلب في خانة الملاحظات لو التطبيق بيسمح.</span>' +
              "</div>" +
              '<div class="field" id="f-receipt"><label>صورة إيصال التحويل <span class="req">*</span></label>' +
                '<label class="drop" id="drop"><b>ارفع صورة الإيصال</b><span>اضغط هنا أو اسحب الصورة (JPG أو PNG، لحد 8 ميجا)</span>' +
                '<input type="file" id="file" accept="image/*"></label>' +
                '<span class="err">لازم ترفع صورة الإيصال</span>' +
                '<div id="preview"></div>' +
              "</div>") +
          '<div class="field" id="f-name"><label for="name">الاسم <span class="req">*</span></label>' +
            '<input type="text" id="name" placeholder="اسمك الكامل" value="' + esc(wiz.name) + '"><span class="err">اكتب اسمك</span></div>' +
          '<div class="field" id="f-phone"><label for="phone">رقم الموبايل / واتساب <span class="req">*</span></label>' +
            '<input type="tel" id="phone" placeholder="01xxxxxxxxx" value="' + esc(wiz.phone) + '"><span class="err">اكتب رقم صحيح (11 رقم)</span></div>' +
          '<div class="field"><label for="note">ملاحظات (اختياري)</label>' +
            '<textarea id="note" placeholder="أي تفاصيل تحب تضيفها">' + esc(wiz.note) + "</textarea></div>" +
          '<div style="display:flex;gap:10px">' +
            '<button class="btn btn-ghost" id="back">رجوع</button>' +
            '<button class="btn btn-primary" id="submit" style="flex:1">' + (free ? "تأكيد الطلب" : "تأكيد الطلب وإرسال الإيصال") + "</button>" +
          "</div>" +
        "</div>";
    }

    if (wiz.step === 3) {
      const o = wiz.order;
      body =
        '<div class="panel result-card">' +
          '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
            "<h2>وصلنا طلبك</h2>" +
            '<span class="status-badge ' + STATUS[o.status].cls + '">' + STATUS[o.status].label + "</span>" +
          "</div>" +
          '<p class="sub">احفظ رقم الطلب ده، هتحتاجه في تتبع الطلب أو لو كلمت الدعم.</p>' +
          '<div class="big-order">' + esc(o.order_no) + "</div>" +
          summaryHtml(p, tier) +
          '<div style="display:flex;gap:10px;flex-wrap:wrap">' +
            '<a class="btn btn-ghost" href="#/status?order=' + encodeURIComponent(o.order_no) + '&phone=' + encodeURIComponent(o.phone) + '">تتبع الطلب</a>' +
            '<a class="btn btn-ghost" href="#/">اطلب تاني</a>' +
          "</div>" +
          supportBox(o.order_no, o.phone, "لو في أي استفسار على الطلب، ابعته هنا وهنرد عليك في نفس الصفحة.") +
        "</div>";
    }

    app.innerHTML =
      '<div class="wrap">' +
        '<div class="crumbs"><a href="#/">الرئيسية</a> / <a href="#/p/' + esc(p.id) + '">' + esc(p.name) + "</a> / <span>طلب</span></div>" +
        stepPills(wiz.step) +
        '<div class="order-layout" style="padding-top:14px' + (wiz.step === 3 ? ";grid-template-columns:1fr" : "") + '">' +
          body +
          (wiz.step === 3
            ? ""
            : '<div class="panel"><h3 style="font-size:15px;color:var(--muted)">ملخص الطلب</h3>' + summaryHtml(p, tier) +
              '<div class="note">' + (free ? "الخدمة مجانية بالكامل." : "الطلب بيتأكد بعد مراجعة الإيصال، عادة في نفس اليوم.") + "</div>" +
            "</div>") +
        "</div>" +
      "</div>";

    bindWizard(p, tier, free);
  }

  function bindWizard(p, tier, free) {
    const step = wiz.step;

    if (step === 1) {
      app.querySelectorAll('input[name="tier"]').forEach((r) => {
        r.addEventListener("change", () => {
          app.querySelectorAll(".tier-option").forEach((o) => o.classList.remove("selected"));
          r.closest(".tier-option").classList.add("selected");
        });
      });
      app.querySelector("#next").addEventListener("click", () => {
        const sel = app.querySelector('input[name="tier"]:checked');
        wiz.tierId = sel ? sel.value : tier.id;
        const extraEl = app.querySelector("#extra");
        if (extraEl) {
          wiz.extra = extraEl.value.trim();
          const wrapEl = app.querySelector("#f-extra");
          if (p.ask && p.ask.required && !wiz.extra) {
            wrapEl.classList.add("invalid");
            extraEl.focus();
            return;
          }
          wrapEl.classList.remove("invalid");
        }
        wiz.step = 2;
        renderWizard();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    if (step === 2) {
      const copyBtn = app.querySelector("#copy");
      if (copyBtn) {
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(state.catalog.settings.vodafoneCash);
            toast("اتنسخ الرقم");
          } catch (e) {
            toast("انسخ الرقم يدوي: " + state.catalog.settings.vodafoneCash);
          }
        });
      }

      const fileInput = app.querySelector("#file");
      const drop = app.querySelector("#drop");
      if (fileInput) {
        drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
        drop.addEventListener("dragleave", () => drop.classList.remove("over"));
        drop.addEventListener("drop", (e) => {
          e.preventDefault();
          drop.classList.remove("over");
          if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
        });
        fileInput.addEventListener("change", () => {
          if (fileInput.files && fileInput.files[0]) handleFile(fileInput.files[0]);
        });
      }

      async function handleFile(file) {
        if (!/^image\//.test(file.type)) { toast("الملف لازم يكون صورة", true); return; }
        if (file.size > 8 * 1024 * 1024) { toast("الصورة أكبر من 8 ميجا", true); return; }
        try {
          const resized = await resizeImage(file);
          wiz.receipt = { dataUrl: resized.dataUrl, name: file.name, size: resized.size };
          app.querySelector("#preview").innerHTML =
            '<div class="receipt-preview"><img src="' + resized.dataUrl + '" alt="">' +
            '<div class="meta"><b>' + esc(file.name) + "</b>" + num(Math.round(resized.size / 1024)) + " كيلوبايت — جاهزة للإرسال</div>" +
            '<button class="btn btn-ghost btn-sm" id="rm">شيل</button></div>';
          app.querySelector("#rm").addEventListener("click", () => {
            wiz.receipt = null;
            app.querySelector("#preview").innerHTML = "";
            if (fileInput) fileInput.value = "";
          });
        } catch (e) {
          toast("مش عارفين نقرا الصورة، جرب صورة تانية", true);
        }
      }

      const nameEl = app.querySelector("#name");
      const phoneEl = app.querySelector("#phone");
      const noteEl = app.querySelector("#note");
      nameEl.value = wiz.name; phoneEl.value = wiz.phone; noteEl.value = wiz.note;

      app.querySelector("#back").addEventListener("click", () => { wiz.step = 1; renderWizard(); });

      app.querySelector("#submit").addEventListener("click", async (ev) => {
        if (wiz.busy) return;
        wiz.name = nameEl.value.trim();
        wiz.phone = phoneEl.value.replace(/[^\d+]/g, "");
        wiz.note = noteEl.value.trim();
        let ok = true;
        if (!wiz.name) { app.querySelector("#f-name").classList.add("invalid"); ok = false; }
        else app.querySelector("#f-name").classList.remove("invalid");
        if (!/^0?1\d{9}$/.test(wiz.phone) && !/^\+?\d{10,15}$/.test(wiz.phone)) {
          app.querySelector("#f-phone").classList.add("invalid"); ok = false;
        } else app.querySelector("#f-phone").classList.remove("invalid");
        if (!free && !wiz.receipt) { app.querySelector("#f-receipt").classList.add("invalid"); ok = false; }
        if (!ok) return;

        const btn = ev.currentTarget;
        btn.disabled = true;
        wiz.busy = true;
        btn.textContent = "بنبعت...";
        try {
          const order = await API.createOrder({
            product_id: p.id,
            tier_id: tier.id,
            name: wiz.name,
            phone: wiz.phone,
            extra: wiz.extra,
            note: wiz.note,
            receipt: wiz.receipt ? { dataUrl: wiz.receipt.dataUrl, name: wiz.receipt.name } : null
          });
          wiz.order = order;
          wiz.step = 3;
          renderWizard();
          window.scrollTo({ top: 0, behavior: "smooth" });
        } catch (e) {
          toast(e.message || "الإرسال فشل، جرب تاني", true);
          btn.disabled = false;
          btn.textContent = free ? "تأكيد الطلب" : "تأكيد الطلب وإرسال الإيصال";
        } finally {
          wiz.busy = false;
        }
      });
    }

    if (step === 3) {
      bindSupportBox(wiz.order.order_no, wiz.order.phone);
    }
  }

  function resizeImage(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 1600;
        let { width, height } = img;
        const scale = Math.min(1, max / Math.max(width, height));
        width = Math.round(width * scale);
        height = Math.round(height * scale);
        const canvas = document.createElement("canvas");
        canvas.width = width; canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        URL.revokeObjectURL(url);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        resolve({ dataUrl, size: Math.round((dataUrl.length * 3) / 4) });
      };
      img.onerror = reject;
      img.src = url;
    });
  }

  /* ---------------- support box (customer) ---------------- */
  function supportBox(orderNo, phone, hint) {
    return (
      '<div class="panel" id="support" style="margin-top:4px">' +
        '<h3 style="font-size:16px">كلّم الدعم</h3>' +
        '<p class="sub">' + esc(hint || "ابعت رسالتك وهنرد عليك هنا.") + "</p>" +
        '<div id="thread"></div>' +
        '<div class="field"><textarea id="msg" placeholder="اكتب رسالتك..."></textarea></div>' +
        '<button class="btn btn-primary" id="send-msg" style="width:fit-content">إرسال</button>' +
      "</div>"
    );
  }

  async function loadThread(orderNo, phone) {
    const box = document.getElementById("thread");
    if (!box) return;
    try {
      const t = await API.lookupThread(orderNo, phone);
      if (!t || !t.messages || !t.messages.length) { box.innerHTML = ""; return; }
      box.innerHTML =
        '<div class="thread">' +
        t.messages.map((m) =>
          '<div class="msg ' + (m.from === "store" ? "msg-store" : "msg-cust") + '">' +
            '<div class="msg-body">' + esc(m.body) + "</div>" +
            '<div class="msg-meta">' + (m.from === "store" ? "الدعم" : "أنت") + " — " + fmtDate(m.at) + "</div>" +
          "</div>"
        ).join("") +
        "</div>";
    } catch (e) { box.innerHTML = ""; }
  }

  function bindSupportBox(orderNo, phone) {
    loadThread(orderNo, phone);
    const btn = document.getElementById("send-msg");
    if (!btn) return;
    btn.addEventListener("click", async () => {
      const ta = document.getElementById("msg");
      const body = ta.value.trim();
      if (!body) { toast("اكتب رسالتك الأول", true); return; }
      btn.disabled = true;
      try {
        await API.sendMessage({ order_no: orderNo, phone: phone, body: body });
        ta.value = "";
        toast("وصلت رسالتك للدعم");
        loadThread(orderNo, phone);
      } catch (e) {
        toast(e.message || "الإرسال فشل", true);
      } finally {
        btn.disabled = false;
      }
    });
  }

  /* ---------------- support page ---------------- */
  function viewSupport(q) {
    navActive("support");
    const orderNo = (q.get("order") || "").trim();
    const phone = (q.get("phone") || "").trim();
    app.innerHTML =
      '<div class="wrap" style="max-width:760px">' +
        '<div class="section-head" style="padding-top:34px"><div><h2>الدعم</h2>' +
          '<p>اكتب رقم الطلب ورقم الموبايل اللي طلبت بيه، وبعدها ابعت رسالتك وهنرد عليك هنا.</p></div></div>' +
        '<div class="panel" id="sup-form">' +
          '<div class="field"><label for="sup-order">رقم الطلب</label>' +
            '<input type="text" id="sup-order" value="' + esc(orderNo) + '" placeholder="ELW-000000-000" autocomplete="off"></div>' +
          '<div class="field"><label for="sup-phone">رقم الموبايل</label>' +
            '<input type="text" id="sup-phone" value="' + esc(phone) + '" placeholder="01xxxxxxxxx" inputmode="tel" autocomplete="off"></div>' +
          '<button class="btn btn-primary" id="sup-open" style="width:fit-content">افتح المحادثة</button>' +
        "</div>" +
        '<div id="sup-live" hidden></div>' +
      "</div>";

    const open = async () => {
      const on = (document.getElementById("sup-order").value || "").trim();
      const ph = (document.getElementById("sup-phone").value || "").trim();
      if (!on || !ph) { toast("اكتب رقم الطلب ورقم الموبايل", true); return; }
      const btn = document.getElementById("sup-open");
      btn.disabled = true;
      try {
        const o = await API.lookupOrder(on, ph);
        if (!o) { toast("مفيش طلب بالبيانات دي", true); return; }
        const live = document.getElementById("sup-live");
        live.hidden = false;
        live.innerHTML =
          '<div class="panel" style="margin-bottom:12px">' +
            '<div class="sub" style="margin:0">الطلب <b>' + esc(o.order_no) + "</b> — " + esc(o.product_name) + " — " + esc(o.tier_label) + "</div>" +
          "</div>" +
          supportBox(o.order_no, o.phone, "رسايلك بتوصل للدعم مربوطة بالطلب، وردهم بيظهر هنا.");
        bindSupportBox(o.order_no, o.phone);
      } catch (e) {
        toast(e.message || "حصلت مشكلة، جرّب تاني", true);
      } finally {
        btn.disabled = false;
      }
    };

    document.getElementById("sup-open").addEventListener("click", open);
    document.getElementById("sup-phone").addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
    if (orderNo && phone) open();
  }

  /* ---------------- status ---------------- */
  function viewStatus(orderNo, phone) {
    navActive("status");
    app.innerHTML =
      '<div class="wrap" style="max-width:820px">' +
        '<div class="section-head" style="padding-top:34px"><div><h2>تتبع طلبك</h2>' +
        '<p>اكتب رقم الطلب ورقم الموبايل اللي طلبت بيه.</p></div></div>' +
        '<div class="panel">' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:14px">' +
            '<div class="field"><label for="o">رقم الطلب</label><input type="text" id="o" placeholder="ELW-000000-000" value="' + esc(orderNo) + '"></div>' +
            '<div class="field"><label for="ph">رقم الموبايل</label><input type="tel" id="ph" placeholder="01xxxxxxxxx" value="' + esc(phone) + '"></div>' +
          "</div>" +
          '<button class="btn btn-primary" id="find" style="width:fit-content">اعرض حالة الطلب</button>' +
        "</div>" +
        '<div id="result" style="padding-bottom:56px"></div>' +
      "</div>";

    const doLookup = async () => {
      const o = app.querySelector("#o").value.trim();
      const ph = app.querySelector("#ph").value.replace(/[^\d+]/g, "");
      const res = app.querySelector("#result");
      if (!o || !ph) { toast("اكتب رقم الطلب والموبايل", true); return; }
      res.innerHTML = '<div class="panel"><p class="sub">بندور على الطلب...</p></div>';
      try {
        const order = await API.lookupOrder(o, ph);
        if (!order) {
          res.innerHTML = '<div class="panel"><p class="sub">مفيش طلب بالرقم ده. راجع رقم الطلب والموبايل.</p></div>';
          return;
        }
        lastLookup = order;
        res.innerHTML = renderStatusResult(order);
        bindSupportBox(order.order_no, order.phone);
      } catch (e) {
        res.innerHTML = '<div class="panel"><p class="sub">' + esc(e.message) + "</p></div>";
      }
    };

    app.querySelector("#find").addEventListener("click", doLookup);
    if (orderNo && phone) doLookup();
  }

  function renderStatusResult(o) {
    const steps = [
      { key: "pending_review", t: "الطلب اتسجل", d: fmtDate(o.created_at) },
      { key: "paid", t: "تم تأكيد الدفع", d: o.paid_at ? fmtDate(o.paid_at) : "بنراجع الإيصال" },
      { key: "completed", t: "تم التنفيذ", d: o.completed_at ? fmtDate(o.completed_at) : "هيتم التفعيل أو إرسال الشريحة" }
    ];
    const rank = { pending_review: 0, paid: 1, completed: 2, rejected: -1 };
    const r = rank[o.status];
    return (
      '<div class="panel result-card" style="margin-top:16px">' +
        '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">' +
          '<div><div class="sub">رقم الطلب</div><div style="font-size:19px;font-weight:800">' + esc(o.order_no) + "</div></div>" +
          '<span class="status-badge ' + STATUS[o.status].cls + '">' + STATUS[o.status].label + "</span>" +
        "</div>" +
        '<div class="summary">' +
          '<div class="row"><span>الخدمة</span><b>' + esc(o.product_name) + "</b></div>" +
          '<div class="row"><span>الباقة</span><b>' + esc(o.tier_label) + "</b></div>" +
          '<div class="row"><span>المبلغ</span><b>' + (Number(o.amount) === 0 ? "مجاني" : money(o.amount)) + "</b></div>" +
          '<div class="row"><span>تاريخ الطلب</span><b>' + fmtDate(o.created_at) + "</b></div>" +
        "</div>" +
        (o.status === "rejected"
          ? '<div class="note">الطلب مرفوض. لو في حاجة مش واضحة كلم الدعم تحت.</div>'
          : '<div class="timeline">' +
              steps.map((s, i) =>
                '<div class="tl-item ' + (r >= i ? "on" : "") + '"><div class="tl-dot"></div>' +
                '<div class="tl-body"><b>' + esc(s.t) + "</b>" + esc(r >= i ? s.d : "لسه") + "</div></div>"
              ).join("") +
            "</div>") +
        supportBox(o.order_no, o.phone, "لو في أي استفسار على الطلب، ابعته هنا وهنرد عليك في نفس الصفحة.") +
      "</div>"
    );
  }

  /* ---------------- admin ---------------- */
  function viewAdmin(q) {
    navActive("admin");
    if (q) {
      const tab = q.get("tab");
      if (tab) state.adminTab = tab;
      if (q.get("q") !== null) state.orderFilter = q.get("q") || "";
      const thread = q.get("thread");
      if (thread) state.activeThread = thread;
    }
    if (!state.admin) {
      renderLogin();
      addBackBar();
      return;
    }
    renderAdmin();
  }

  function renderLogin() {
    app.innerHTML =
      '<div class="wrap" style="max-width:460px">' +
        '<div class="section-head" style="padding-top:40px"><div><h2>لوحة التحكم</h2>' +
        '<p>دخول المسؤول فقط.</p></div></div>' +
        '<div class="panel">' +
          '<div class="field" id="f-email"><label for="email">الإيميل</label>' +
            '<input type="text" id="email" autocomplete="username" placeholder="you@example.com">' +
            '<span class="err">اكتب الإيميل</span></div>' +
          '<div class="field" id="f-pass"><label for="pass">كلمة السر</label>' +
            '<input type="password" id="pass" autocomplete="current-password" placeholder="••••••••">' +
            '<span class="err">اكتب كلمة السر</span></div>' +
          '<button class="btn btn-primary btn-block" id="login">دخول</button>' +
          '<div class="note">الحساب بيتعمل على السيرفر، وكلمة السر متخزنة hash مش في الكود:<code class="cmd">node server/set-admin.mjs</code></div>' +
        "</div>" +
        '<div style="padding-bottom:56px"></div>' +
      "</div>";

    const submit = async () => {
      const email = app.querySelector("#email").value.trim();
      const pass = app.querySelector("#pass").value;
      if (!email || !pass) {
        app.querySelector("#f-email").classList.toggle("invalid", !email);
        app.querySelector("#f-pass").classList.toggle("invalid", !pass);
        return;
      }
      const btn = app.querySelector("#login");
      btn.disabled = true; btn.textContent = "بندخل...";
      try {
        const s = await API.adminLogin(email, pass);
        state.admin = { email: (s && s.email) || email };
        toast("أهلاً بيك");
        renderAdmin();
      } catch (e) {
        toast(e.message || "الإيميل أو كلمة السر غلط", true);
        btn.disabled = false; btn.textContent = "دخول";
      }
    };
    app.querySelector("#login").addEventListener("click", submit);
    app.querySelector("#pass").addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
  }

  async function renderAdmin() {
    app.innerHTML =
      '<div class="wrap">' +
        '<div class="admin-head"><div><h2>لوحة التحكم</h2>' +
        '<div class="sub" style="color:var(--muted-2);font-size:13px">' + esc(state.admin.email) + "</div></div>" +
        '<button class="btn btn-ghost btn-sm" id="logout">خروج</button></div>' +
        '<div class="tabs">' +
          '<a class="tab' + (state.adminTab === "orders" ? " active" : "") + '" href="#/admin?tab=orders">الطلبات</a>' +
          '<a class="tab' + (state.adminTab === "messages" ? " active" : "") + '" href="#/admin?tab=messages">الرسائل <span id="unread-badge"></span></a>' +
          '<a class="tab' + (state.adminTab === "prices" ? " active" : "") + '" href="#/admin?tab=prices">الأسعار</a>' +
        "</div>" +
        '<div id="admin-body" style="padding:18px 0 56px"></div>' +
      "</div>";

    app.querySelector("#logout").addEventListener("click", async () => {
      await API.adminLogout();
      state.admin = null;
      toast("خرجت");
      renderLogin();
    });

    if (state.adminTab === "messages") await renderMessages();
    else if (state.adminTab === "prices") await renderPrices();
    else await renderOrders();

    addBackBar();

    startPolling();
  }

  function startPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(async () => {
      if (!state.admin) return;
      try {
        const threads = await API.adminThreads();
        const unread = threads.reduce((s, t) => s + (t.unread_admin || 0), 0);
        const badge = document.getElementById("unread-badge");
        if (badge) badge.innerHTML = unread ? '<span class="badge-dot">' + unread + "</span>" : "";
        if (unread > state.knownUnread) {
          toast("وصلتك رسالة جديدة من " + (threads.find((t) => t.unread_admin) || {}).name);
          if (state.adminTab === "messages") renderMessages();
        }
        state.knownUnread = unread;
      } catch (e) { /* silent */ }
    }, 20000);
  }

  async function renderOrders() {
    const body = document.getElementById("admin-body");
    body.innerHTML = '<div class="panel"><p class="sub">بنجيب الطلبات...</p></div>';
    let orders;
    try { orders = await API.adminOrders(); } catch (e) {
      body.innerHTML = '<div class="panel"><p class="sub">' + esc(e.message) + "</p></div>";
      return;
    }
    state.orders = orders;
    const filter = (state.orderFilter || "").trim().toLowerCase();
    const shown = filter
      ? orders.filter((o) =>
          o.order_no.toLowerCase().indexOf(filter) > -1 ||
          String(o.phone).indexOf(filter) > -1 ||
          String(o.name || "").toLowerCase().indexOf(filter) > -1)
      : orders;
    const by = (s) => orders.filter((o) => o.status === s).length;
    const collected = orders
      .filter((o) => o.status === "paid" || o.status === "completed")
      .reduce((s, o) => s + Number(o.amount || 0), 0);

    body.innerHTML =
      '<div class="stat-row">' +
        '<div class="stat"><b>' + by("pending_review") + "</b><span>قيد المراجعة</span></div>" +
        '<div class="stat"><b>' + by("paid") + "</b><span>مدفوع</span></div>" +
        '<div class="stat"><b>' + by("completed") + "</b><span>تم التنفيذ</span></div>" +
        '<div class="stat"><b>' + money(collected) + "</b><span>إجمالي المتحصل</span></div>" +
      "</div>" +
      (filter
        ? '<div class="filter-chip">فلتر: <b>' + esc(state.orderFilter) + '</b><button class="btn btn-sm btn-ghost" id="clear-filter">مسح</button></div>'
        : "") +
      '<div class="table-wrap">' +
      '<table><thead><tr><th>رقم الطلب</th><th>التاريخ</th><th>العميل</th><th>الخدمة</th><th>المبلغ</th><th>الحالة</th><th>الإيصال</th><th>إجراءات</th></tr></thead><tbody>' +
      (shown.length
        ? shown.map(orderRow).join("")
        : '<tr><td colspan="8"><div class="empty">' + (filter ? "مفيش طلب بالرقم ده." : "مفيش طلبات لسه.") + "</div></td></tr>") +
      "</tbody></table></div>";

    const clearBtn = body.querySelector("#clear-filter");
    if (clearBtn) {
      clearBtn.addEventListener("click", () => {
        state.orderFilter = "";
        history.replaceState(null, "", "#/admin?tab=orders");
        renderOrders();
      });
    }

    body.querySelectorAll("[data-status]").forEach((b) => {
      b.addEventListener("click", async () => {
        const orderNo = b.dataset.order;
        const status = b.dataset.status;
        b.disabled = true;
        try {
          await API.adminSetStatus(orderNo, status);
          toast("اتحدثت الحالة");
          renderOrders();
        } catch (e) {
          toast(e.message || "التحديث فشل", true);
          b.disabled = false;
        }
      });
    });

    body.querySelectorAll("[data-receipt]").forEach((a) => {
      a.addEventListener("click", async (e) => {
        e.preventDefault();
        const orderNo = a.dataset.receipt;
        const order = state.orders.find((o) => o.order_no === orderNo);
        try {
          const url = await API.receiptUrl(order);
          if (url) window.open(url, "_blank", "noopener");
          else toast("مفيش إيصال على الطلب ده", true);
        } catch (err) { toast("مش قادرين نفتح الإيصال", true); }
      });
    });
  }

  function orderRow(o) {
    const s = STATUS[o.status] || STATUS.pending_review;
    const actions =
      (o.status === "pending_review"
        ? '<button class="btn btn-sm btn-ok" data-status="paid" data-order="' + esc(o.order_no) + '">تأكيد الدفع</button>'
        : "") +
      (o.status === "paid"
        ? '<button class="btn btn-sm btn-ok" data-status="completed" data-order="' + esc(o.order_no) + '">تم التنفيذ</button>'
        : "") +
      (o.status !== "rejected"
        ? '<button class="btn btn-sm btn-danger" data-status="rejected" data-order="' + esc(o.order_no) + '">رفض</button>'
        : '<button class="btn btn-sm btn-warn" data-status="pending_review" data-order="' + esc(o.order_no) + '">إرجاع للمراجعة</button>');
    return (
      "<tr>" +
        '<td><b style="font-variant-numeric:tabular-nums">' + esc(o.order_no) + "</b></td>" +
        '<td class="muted">' + fmtDate(o.created_at) + "</td>" +
        "<td>" + esc(o.name) + '<div class="muted">' + esc(o.phone) + "</div></td>" +
        "<td>" + esc(o.product_name) + '<div class="muted">' + esc(o.tier_label) + "</div></td>" +
        "<td><b>" + (Number(o.amount) === 0 ? "مجاني" : money(o.amount)) + "</b></td>" +
        '<td><span class="status-badge ' + s.cls + '">' + s.label + "</span></td>" +
        '<td>' + ((o.receipt_path || o.has_receipt)
          ? '<a href="#" class="btn btn-sm btn-ghost" data-receipt="' + esc(o.order_no) + '">عرض</a>'
          : '<span class="muted">—</span>') + "</td>" +
        '<td><div class="actions">' + actions + "</div></td>" +
      "</tr>"
    );
  }

  async function renderMessages() {
    const body = document.getElementById("admin-body");
    let threads;
    try { threads = await API.adminThreads(); } catch (e) {
      body.innerHTML = '<div class="panel"><p class="sub">' + esc(e.message) + "</p></div>";
      return;
    }
    state.threads = threads;
    state.knownUnread = threads.reduce((s, t) => s + (t.unread_admin || 0), 0);
    const badge = document.getElementById("unread-badge");
    if (badge) badge.innerHTML = state.knownUnread ? '<span class="badge-dot">' + state.knownUnread + "</span>" : "";

    const active = state.activeThread || (threads[0] && threads[0].id);
    body.innerHTML =
      '<div class="inbox">' +
        '<div class="inbox-list">' +
          (threads.length
            ? threads.map((t) =>
                '<button class="thread-item' + (t.id === active ? " active" : "") + '" data-thread="' + esc(t.id) + '">' +
                  '<div class="ti-top"><b>' + esc(t.name || t.phone) + "</b>" +
                    (t.unread_admin ? '<span class="badge-dot">' + t.unread_admin + "</span>" : "") + "</div>" +
                  '<div class="ti-sub">' + esc(t.last_message || "") + "</div>" +
                  '<div class="ti-meta"><span class="ti-orders">' + esc(t.order_nos && t.order_nos.length ? t.order_nos.join(" · ") : "بدون طلب") + '</span><span class="ti-time">' + fmtTime(t.updated_at) + "</span></div>" +
                "</button>"
              ).join("")
            : '<div class="empty">مفيش رسائل لسه.</div>') +
        "</div>" +
        '<div class="inbox-pane" id="pane">' +
          (active ? '<p class="sub">بنفتح المحادثة...</p>' : '<div class="empty">اختار محادثة من الشمال.</div>') +
        "</div>" +
      "</div>";

    body.querySelectorAll("[data-thread]").forEach((b) => {
      b.addEventListener("click", () => {
        state.activeThread = b.dataset.thread;
        renderMessages();
      });
    });

    if (active) openThread(active);
  }

  async function openThread(id) {
    const pane = document.getElementById("pane");
    if (!pane) return;
    try {
      const t = await API.adminThread(id);
      state.activeThread = id;
      const known = (state.threads || []).find((x) => x.id === id);
      const was = known ? known.unread_admin || 0 : 0;
      if (was) {
        const item = document.querySelector('[data-thread="' + id + '"] .badge-dot');
        if (item) item.remove();
        known.unread_admin = 0;
        state.knownUnread = Math.max(0, state.knownUnread - was);
        const tabBadge = document.getElementById("unread-badge");
        if (tabBadge) tabBadge.innerHTML = state.knownUnread ? '<span class="badge-dot">' + state.knownUnread + "</span>" : "";
      }
      pane.innerHTML =
        '<div class="pane-head"><div><b>' + esc(t.name || t.phone) + "</b>" +
          '<div class="muted">' + esc(t.phone) + (t.order_nos && t.order_nos.length ? " · " + esc(t.order_nos.join(" · ")) : "") + "</div></div>" +
        "</div>" +
        '<div class="thread">' +
          (t.messages || []).map((m) =>
            '<div class="msg ' + (m.from === "store" ? "msg-store" : "msg-cust") + '">' +
              '<div class="msg-body">' + esc(m.body) + "</div>" +
              '<div class="msg-meta">' + (m.from === "store" ? "أنت" : esc(t.name || "العميل")) + " — " + fmtDate(m.at) + "</div>" +
            "</div>"
          ).join("") +
        "</div>" +
        '<div class="field"><textarea id="reply" placeholder="اكتب الرد..."></textarea></div>' +
        '<button class="btn btn-primary" id="send-reply" style="width:fit-content">إرسال الرد</button>';

      pane.querySelector("#send-reply").addEventListener("click", async (ev) => {
        const ta = pane.querySelector("#reply");
        const body = ta.value.trim();
        if (!body) { toast("اكتب الرد الأول", true); return; }
        ev.currentTarget.disabled = true;
        try {
          await API.adminReply(id, body);
          toast("الرد اتبعت");
          state.knownUnread = Math.max(0, state.knownUnread);
          openThread(id);
          renderMessages();
        } catch (e) {
          toast(e.message || "الإرسال فشل", true);
          ev.currentTarget.disabled = false;
        }
      });
    } catch (e) {
      pane.innerHTML = '<p class="sub">' + esc(e.message) + "</p>";
    }
  }

  async function renderPrices() {
    const body = document.getElementById("admin-body");
    let cat;
    try { cat = await API.getCatalog(); } catch (e) {
      body.innerHTML = '<div class="panel"><p class="sub">' + esc(e.message) + "</p></div>";
      return;
    }
    const groups = cat.categories.map((c) => {
      const items = cat.products.filter((p) => p.cat === c.id);
      if (!items.length) return "";
      return (
        '<div class="price-group"><h4>' + esc(c.name) + "</h4>" +
        items.map((p) =>
          (p.tiers || []).map((t) =>
            '<div class="price-row"><div class="pname">' + esc(p.name) + "<span>" + esc(t.label) + "</span></div>" +
              '<div class="price-input"><input type="number" min="0" step="1" value="' + Number(t.price) + '" data-pid="' + esc(p.id) + '" data-tid="' + esc(t.id) + '"><span>ج.م</span></div>' +
            "</div>"
          ).join("")
        ).join("") +
        "</div>"
      );
    }).join("");

    body.innerHTML =
      '<div class="panel" style="margin-bottom:16px">' +
        "<h2>الإعدادات</h2>" +
        '<div class="field"><label for="cash">رقم فودافون كاش</label>' +
          '<input type="text" id="cash" value="' + esc(cat.settings.vodafoneCash) + '"></div>' +
        '<p class="sub">الرقم ده هو اللي بيظهر للعميل في خطوة الدفع.</p>' +
      "</div>" +
      groups +
      '<button class="btn btn-primary" id="save-prices">حفظ التعديلات</button>' +
      '<p class="sub" style="margin-top:10px">التعديل بيحفظ في <code>data/products.json</code> (أو جدول catalogue في Supabase) وبانرجع نعرضه على الموقع فوراً.</p>';

    body.querySelector("#save-prices").addEventListener("click", async (ev) => {
      const btn = ev.currentTarget;
      btn.disabled = true; btn.textContent = "بنحفظ...";
      const next = JSON.parse(JSON.stringify(cat));
      next.settings.vodafoneCash = body.querySelector("#cash").value.trim();
      body.querySelectorAll("input[data-pid]").forEach((inp) => {
        const p = next.products.find((x) => x.id === inp.dataset.pid);
        if (!p) return;
        const t = p.tiers.find((x) => x.id === inp.dataset.tid);
        if (!t) return;
        t.price = Math.max(0, Number(inp.value) || 0);
      });
      try {
        await API.adminSaveCatalog(next);
        state.catalog = next;
        document.querySelectorAll("[data-cash]").forEach((el) => { el.textContent = next.settings.vodafoneCash; });
        toast("الأسعار اتحدثت");
      } catch (e) {
        toast(e.message || "الحفظ فشل", true);
      } finally {
        btn.disabled = false; btn.textContent = "حفظ التعديلات";
      }
    });
  }

  /* ---------------- boot ---------------- */
  document.getElementById("year").textContent = new Date().getFullYear();
  document.addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest("[data-goto]") : null;
    if (!a) return;
    e.preventDefault();
    pendingScroll = a.dataset.goto;
    if (location.hash === "" || location.hash === "#" || location.hash === "#/") afterRender();
    else location.hash = "#/";
  });
  window.addEventListener("hashchange", route);
  route();

  API.adminSession()
    .then((s) => { if (s) { state.admin = { email: s.email }; if ((location.hash || "").indexOf("#/admin") === 0) route(); } })
    .catch(() => {});
})();



(function () {
  const APP = document.getElementById("app");
  const API2 = window.API;
  const A2 = { adminTab: "orders", admin: null, activeThread: null, orders: [], catalog: null, threads: [], knownUnread: 0, pollTimer: null };
  const ASTATUS = { pending_review: { label: "قيد المراجعة" }, paid: { label: "مدفوع" }, completed: { label: "تم التنفيذ" }, rejected: { label: "مرفوض" } };
  function aesc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function amoney(n) { return Number(n || 0).toLocaleString("ar-EG") + " ج.م"; }
  function adate(t) { try { return new Date(t).toLocaleString("ar-EG", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } }
  function atime(t) { try { return new Date(t).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }); } catch (e) { return ""; } }
  function atost(msg, isErr) {
    var el = document.getElementById("toast"); if (!el) return;
    el.textContent = msg; el.hidden = false;
    el.style.background = isErr ? "#b8392f" : "";
    clearTimeout(atost._t);
    atost._t = setTimeout(function () { el.hidden = true; el.style.background = ""; }, 3200);
  }

  /* ---------- admin v2: username login + simple screens ---------- */
  const ADM_EMAIL = "admin@elwakel.local";
  const ADM_URL = "https://qayxtikxweltoqxizssp.supabase.co";
  const ADM_KEY = "sb_publishable_VB2v0rnCgAJJcedF_4VjXw_xRiyO4O_";
  const ADM_SESS = "elwakel.admin.session";

  let admMem = null;
  function admRead() { if (admMem) return admMem; try { return JSON.parse(localStorage.getItem(ADM_SESS) || "null"); } catch (e) { return null; } }
  function admSave(s) { admMem = s; try { if (localStorage.getItem(ADM_SESS)) localStorage.setItem(ADM_SESS, JSON.stringify(s)); } catch (e) {} }
  function admClear() { admMem = null; try { localStorage.removeItem(ADM_SESS); sessionStorage.removeItem(ADM_SESS); } catch (e) {} }
  async function admEnsure() {
    const s = admRead();
    if (!s || !s.refresh_token) return s;
    if (s.expires_at && Date.now() < s.expires_at - 60000) return s;
    try {
      const r = await fetch(ADM_URL + "/auth/v1/token?grant_type=refresh_token", { method: "POST", headers: { apikey: ADM_KEY, "Content-Type": "application/json" }, body: JSON.stringify({ refresh_token: s.refresh_token }) });
      if (!r.ok) { admClear(); return null; }
      const d = await r.json();
      const ns = { access_token: d.access_token, refresh_token: d.refresh_token || s.refresh_token, username: s.username, expires_at: Date.now() + ((d.expires_in || 3600) * 1000) };
      admSave(ns);
      return ns;
    } catch (e) { return s; }
  }
  function admTok() { const s = admRead(); return (s && s.access_token) || ""; }
  function admPut(payload) {
    return fetch(ADM_URL + "/auth/v1/user", {
      method: "PUT",
      headers: { apikey: ADM_KEY, Authorization: "Bearer " + admTok(), "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (r) { if (!r.ok) throw new Error("مش قادرين نحفظ"); return r.json(); });
  }
  async function admLogin(username, password, remember) {
    const uname = String(username || "").trim();
    const r = await fetch(ADM_URL + "/auth/v1/token?grant_type=password", {
      method: "POST",
      headers: { apikey: ADM_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email: ADM_EMAIL, password: password })
    });
    if (!r.ok) throw new Error("اسم المستخدم أو كلمة السر غلط");
    const d = await r.json();
    const meta = (d.user && d.user.user_metadata) || {};
    const saved = String(meta.username || "").trim();
    if (saved && saved.toLowerCase() !== uname.toLowerCase()) throw new Error("اسم المستخدم أو كلمة السر غلط");
    if (!saved && uname) {
      await fetch(ADM_URL + "/auth/v1/user", {
        method: "PUT",
        headers: { apikey: ADM_KEY, Authorization: "Bearer " + d.access_token, "Content-Type": "application/json" },
        body: JSON.stringify({ data: { username: uname } })
      });
    }
    const s = { access_token: d.access_token, refresh_token: d.refresh_token, username: saved || uname, expires_at: Date.now() + ((d.expires_in || 3600) * 1000) };
    admMem = null;
    try { localStorage.removeItem(ADM_SESS); sessionStorage.removeItem(ADM_SESS); } catch (e) {}
    if (remember) { try { localStorage.setItem(ADM_SESS, JSON.stringify(s)); } catch (e) {} }
    admSave(s);
    return s;
  }

  function renderLogin() {
    APP.innerHTML =
      '<div class="wrap" style="max-width:460px">' +
        '<div class="section-head" style="padding-top:34px"><div><h2>لوحة التحكم</h2><p>دخول المسؤول فقط.</p></div></div>' +
        '<div class="login-box">' +
          '<label for="user">اسم المستخدم</label>' +
          '<input type="text" id="user" autocomplete="username" placeholder="اسم المستخدم" autocapitalize="none">' +
          '<label for="pass">كلمة السر</label>' +
          '<input type="password" id="pass" autocomplete="current-password" placeholder="••••••••">' +
          '<label class="remember" for="remember"><input type="checkbox" id="remember" checked><span>حفظ تسجيل الدخول</span></label>' +
          '<button id="login">دخول</button>' +
        "</div><div style=\"padding-bottom:56px\"></div></div>";
    const go = async () => {
      const u = APP.querySelector("#user").value.trim();
      const p = APP.querySelector("#pass").value;
      if (!u || !p) { atost("اكتب اسم المستخدم وكلمة السر", true); return; }
      const b = APP.querySelector("#login");
      b.disabled = true; b.textContent = "بندخل...";
      try {
        const s = await admLogin(u, p, !!(APP.querySelector("#remember") && APP.querySelector("#remember").checked));
        A2.admin = { username: s.username };
        atost("أهلاً بيك");
        renderAdmin();
      } catch (e) {
        atost(e.message || "اسم المستخدم أو كلمة السر غلط", true);
        b.disabled = false; b.textContent = "دخول";
      }
    };
    APP.querySelector("#login").addEventListener("click", go);
    APP.querySelector("#pass").addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  }

  async function renderAdmin() {
    const tabs = [["balance", "الرصيد"], ["orders", "الطلبات"], ["messages", "الرسائل"], ["prices", "الأسعار"], ["account", "الحساب"]];
    APP.innerHTML =
      '<div class="wrap"><div class="adm-head"><h2>لوحة التحكم</h2>' +
        '<button class="btn btn-ghost btn-sm" id="logout">خروج</button></div>' +
        '<div class="seg">' + tabs.map((t) =>
          '<a href="#/admin?tab=' + t[0] + '" class="' + (A2.adminTab === t[0] ? "on" : "") + '">' + t[1] +
            (t[0] === "messages" ? '<span class="bdg" id="unread-badge" style="display:none"></span>' : "") + "</a>").join("") +
        '</div><div id="admin-body" style="padding:2px 0 56px"></div></div>';

    APP.querySelector("#logout").addEventListener("click", async () => {
      const t = admTok();
      admClear();
      if (t) { try { await fetch(ADM_URL + "/auth/v1/logout", { method: "POST", headers: { apikey: ADM_KEY, Authorization: "Bearer " + t } }); } catch (e) {} }
      A2.admin = null;
      if (A2.pollTimer) { clearInterval(A2.pollTimer); A2.pollTimer = null; }
      atost("خرجت");
      renderLogin();
    });

    if (A2.adminTab === "balance") await renderBalance();
    else if (A2.adminTab === "messages") await renderMessages();
    else if (A2.adminTab === "prices") await renderPrices();
    else if (A2.adminTab === "account") renderAccount();
    else await renderOrders();
    startPolling();
  }

  function startPolling() {
    if (A2.pollTimer) clearInterval(A2.pollTimer);
    A2.pollTimer = setInterval(async () => {
      if (!A2.admin) return;
      try {
        const th = await API2.adminThreads();
        const un = th.reduce((s, t) => s + (t.unread_admin || 0), 0);
        const b = document.getElementById("unread-badge");
        if (b) { b.textContent = un || ""; b.style.display = un ? "inline-block" : "none"; }
        if (un > (A2.knownUnread || 0)) {
          const t = th.find((x) => x.unread_admin);
          if (t) atost("وصلتك رسالة من " + (t.name || t.phone));
          if (A2.adminTab === "messages" && !A2.activeThread) renderMessages();
        }
        A2.knownUnread = un;
      } catch (e) {}
    }, 20000);
  }

  async function renderOrders() {
    const body = document.getElementById("admin-body");
    body.innerHTML = '<div class="card"><p class="sub">بنجيب الطلبات...</p></div>';
    let orders;
    try { orders = await API2.adminOrders(); } catch (e) {
      body.innerHTML = '<div class="card"><p class="sub">' + aesc(e.message) + "</p></div>"; return;
    }
    A2.orders = orders;
    const fresh = orders.filter((o) => o.status === "pending_review");
    const done = orders.filter((o) => o.status !== "pending_review");
    body.innerHTML =
      '<div class="sec-t"><span>طلبات جديدة</span><span>' + fresh.length + "</span></div>" +
      (fresh.length ? fresh.map(orderCard).join("")
        : '<div class="card"><p class="sub" style="margin:0">مفيش طلبات جديدة.</p></div>') +
      (done.length
        ? '<div class="sec-t" style="margin-top:18px"><span>خلصت عليها</span><span>' + done.length + "</span></div>" +
          '<div class="card" style="padding:6px 14px"><div class="done-bar" id="done-toggle" style="padding:12px 0">' +
          '<span>اعرض اللي خلص</span><span id="done-arrow">▾</span></div>' +
          '<div id="done-list" style="display:none">' + done.map(miniRow).join("") + "</div></div>" : "");

    body.querySelectorAll("[data-status]").forEach((b) => {
      b.addEventListener("click", async () => {
        b.disabled = true;
        try {
          await API2.adminSetStatus(b.dataset.order, b.dataset.status);
          atost(b.dataset.status === "paid" ? "اتقبل الطلب" : "الطلب اترفض");
          renderOrders();
        } catch (e) { atost(e.message || "التحديث فشل", true); b.disabled = false; }
      });
    });
    const tg = body.querySelector("#done-toggle");
    if (tg) tg.addEventListener("click", () => {
      const l = document.getElementById("done-list");
      const open = l.style.display !== "none";
      l.style.display = open ? "none" : "block";
      document.getElementById("done-arrow").textContent = open ? "▾" : "▴";
    });
    body.querySelectorAll("[data-receipt]").forEach((el) => {
      el.addEventListener("click", async (e) => {
        e.preventDefault();
        const o = A2.orders.find((x) => x.order_no === el.dataset.receipt);
        try {
          const u = await API2.receiptUrl(o);
          if (u) window.open(u, "_blank", "noopener"); else atost("مفيش إيصال", true);
        } catch (err) { atost("مش قادرين نفتح الإيصال", true); }
      });
    });
    body.querySelectorAll("[data-thumb]").forEach(async (img) => {
      const o = A2.orders.find((x) => x.order_no === img.dataset.thumb);
      try { const u = await API2.receiptUrl(o); if (u) img.src = u; } catch (e) {}
    });
  }

  function orderCard(o) {
    const has = o.receipt_path || o.has_receipt;
    return '<div class="card"><div class="row1"><div class="svc">' + aesc(o.product_name) +
      '<div class="muted" style="font-size:13px;font-weight:500">' + aesc(o.tier_label) + "</div></div>" +
      '<div class="amt">' + (Number(o.amount) === 0 ? "مجاني" : amoney(o.amount)) + "</div></div>" +
      '<div class="who"><b>' + aesc(o.name) + '</b><a href="tel:' + aesc(o.phone) + '">' + aesc(o.phone) + "</a>" +
      '<span class="muted" style="font-size:12px">' + aesc(o.order_no) + " · " + adate(o.created_at) + "</span></div>" +
      (has ? '<div class="thumbs"><a href="#" class="thumb" data-receipt="' + aesc(o.order_no) + '">' +
        '<img data-thumb="' + aesc(o.order_no) + '" alt=""><span>الإيصال</span></a></div>'
        : '<div class="muted" style="margin-top:12px;font-size:13px">مفيش إيصال مرفوع</div>') +
      '<div class="big-actions"><button class="b-ok" data-status="paid" data-order="' + aesc(o.order_no) + '">أقبل</button>' +
      '<button class="b-no" data-status="rejected" data-order="' + aesc(o.order_no) + '">أرفض</button></div></div>';
  }

  function miniRow(o) {
    const s = ASTATUS[o.status] || STATUS.pending_review;
    return '<div class="mini"><div class="l"><b>' + aesc(o.name) + '</b><span class="muted">' +
      aesc(o.product_name) + " · " + aesc(o.order_no) + "</span></div>" +
      '<span class="pill ' + (o.status === "rejected" ? "p-no" : "p-ok") + '">' + s.label + "</span></div>";
  }

  async function renderMessages() {
    const body = document.getElementById("admin-body");
    if (A2.activeThread) return openThread(A2.activeThread);
    let th;
    try { th = await API2.adminThreads(); } catch (e) {
      body.innerHTML = '<div class="card"><p class="sub">' + aesc(e.message) + "</p></div>"; return;
    }
    A2.threads = th;
    const un = th.reduce((s, t) => s + (t.unread_admin || 0), 0);
    A2.knownUnread = un;
    const b = document.getElementById("unread-badge");
    if (b) { b.textContent = un || ""; b.style.display = un ? "inline-block" : "none"; }
    body.innerHTML = '<div class="sec-t"><span>الرسائل</span><span>' + th.length + "</span></div>" +
      (th.length ? '<div class="tlist">' + th.map((t) =>
        '<button class="titem" data-thread="' + aesc(t.id) + '"><div style="flex:1;min-width:0"><b>' +
        aesc(t.name || t.phone) + '</b><div class="sub2">' + aesc(t.last_message || "") + '</div>' +
        '<div class="sub2" style="opacity:.75">' + aesc((t.order_nos || []).join(" · ") || "بدون طلب") + " · " + atime(t.updated_at) + "</div></div>" +
        (t.unread_admin ? '<span class="un">' + t.unread_admin + "</span>" : "") + "</button>").join("") + "</div>"
        : '<div class="card"><p class="sub" style="margin:0">مفيش رسائل لسه.</p></div>');
    body.querySelectorAll("[data-thread]").forEach((x) => {
      x.addEventListener("click", () => { A2.activeThread = x.dataset.thread; renderMessages(); });
    });
  }

  async function openThread(id) {
    const body = document.getElementById("admin-body");
    body.innerHTML = '<div class="card"><p class="sub">بنفتح المحادثة...</p></div>';
    let t;
    try { t = await API2.adminThread(id); } catch (e) {
      body.innerHTML = '<div class="card"><p class="sub">' + aesc(e.message) + "</p></div>"; return;
    }
    body.innerHTML = '<button class="btn btn-ghost btn-sm" id="back-list" style="margin-bottom:10px">‹ كل الرسائل</button>' +
      '<div class="card"><div class="row1"><div class="svc">' + aesc(t.name || t.phone) +
      '<div class="muted" style="font-size:13px;font-weight:500">' + aesc(t.phone) +
      ((t.order_nos && t.order_nos.length) ? " · " + aesc(t.order_nos.join(" · ")) : "") + "</div></div></div>" +
      '<div class="chat">' + (t.messages || []).map((m) =>
        '<div class="bub ' + (m.from === "store" ? "s" : "c") + '">' + aesc(m.body) + '<span class="t">' +
        (m.from === "store" ? "أنت" : aesc(t.name || "العميل")) + " — " + adate(m.at) + "</span></div>").join("") +
      '</div><div class="reply"><textarea id="reply" placeholder="اكتب الرد..."></textarea>' +
      '<button id="send-reply">إرسال</button></div></div>';
    body.querySelector("#back-list").addEventListener("click", () => { A2.activeThread = null; renderMessages(); });
    body.querySelector("#send-reply").addEventListener("click", async (ev) => {
      const ta = body.querySelector("#reply");
      const txt = ta.value.trim();
      if (!txt) { atost("اكتب الرد الأول", true); return; }
      ev.currentTarget.disabled = true;
      try { await API2.adminReply(id, txt); atost("الرد اتبعت"); openThread(id); }
      catch (e) { atost(e.message || "الإرسال فشل", true); ev.currentTarget.disabled = false; }
    });
  }

  async function renderPrices() {
    const body = document.getElementById("admin-body");
    let cat;
    try { cat = await API2.getCatalog(); } catch (e) {
      body.innerHTML = '<div class="card"><p class="sub">' + aesc(e.message) + "</p></div>"; return;
    }
    A2.catalog = cat;
    const rows = [];
    cat.categories.forEach((c) => cat.products.filter((p) => p.cat === c.id)
      .forEach((p) => (p.tiers || []).forEach((t) => rows.push({ p: p, t: t }))));
    body.innerHTML = '<div class="sec-t"><span>الأسعار</span><span>' + rows.length + "</span></div>" +
      '<div class="card"><div class="prow" style="border-bottom:0"><div class="pn">رقم فودافون كاش<span>اللي بيظهر للعميل</span></div>' +
      '<input type="text" id="cash" value="' + aesc(cat.settings.vodafoneCash) + '" style="width:120px;direction:ltr">' +
      '<button id="save-cash">حفظ</button></div></div>' +
      '<div class="card">' + rows.map((r) =>
        '<div class="prow"><div class="pn">' + aesc(r.p.name) + "<span>" + aesc(r.t.label) + "</span></div>" +
        '<input type="number" min="0" step="1" value="' + Number(r.t.price) + '" data-pid="' + aesc(r.p.id) + '" data-tid="' + aesc(r.t.id) + '">' +
        '<button data-save="' + aesc(r.p.id) + "|" + aesc(r.t.id) + '">حفظ</button></div>').join("") + "</div>";

    async function save(mut) {
      const next = JSON.parse(JSON.stringify(A2.catalog));
      mut(next);
      await API2.adminSaveCatalog(next);
      A2.catalog = next;
      document.querySelectorAll("[data-cash]").forEach((el) => { el.textContent = next.settings.vodafoneCash; });
    }
    body.querySelector("#save-cash").addEventListener("click", async (ev) => {
      const b = ev.currentTarget; b.disabled = true;
      try { await save((n) => { n.settings.vodafoneCash = body.querySelector("#cash").value.trim(); });
        atost("الرقم اتحفظ"); b.textContent = "اتحفظ ✓"; b.classList.add("ok");
      } catch (e) { atost(e.message || "الحفظ فشل", true); }
      finally { b.disabled = false; setTimeout(() => { b.textContent = "حفظ"; b.classList.remove("ok"); }, 1600); }
    });
    body.querySelectorAll("[data-save]").forEach((b) => {
      b.addEventListener("click", async () => {
        const parts = b.dataset.save.split("|");
        const inp = body.querySelector('input[data-pid="' + parts[0] + '"][data-tid="' + parts[1] + '"]');
        const val = Math.max(0, Number(inp.value) || 0);
        b.disabled = true;
        try {
          await save((n) => { const p = n.products.find((x) => x.id === parts[0]);
            const t = p && p.tiers.find((x) => x.id === parts[1]); if (t) t.price = val; });
          atost("السعر اتحفظ"); b.textContent = "اتحفظ ✓"; b.classList.add("ok");
        } catch (e) { atost(e.message || "الحفظ فشل", true); }
        finally { b.disabled = false; setTimeout(() => { b.textContent = "حفظ"; b.classList.remove("ok"); }, 1600); }
      });
    });
  }

  async function renderBalance() {
    const body = document.getElementById("admin-body");
    if (!body) return;
    body.innerHTML =
      '<div class="bal-card">' +
        '<div class="bal-top"><span class="bal-ico">💵</span><span>رصيدك الحالي المتاح للسحب</span></div>' +
        '<div class="bal-amt" id="bal-amt"><span class="bal-skel">...</span></div>' +
        '<div class="bal-sub"><span class="bal-badge">متاح للسحب</span><span id="bal-date"></span></div>' +
      '</div>';
    let amt = null, upd = "";
    try {
      const r = await fetch(ADM_URL + "/auth/v1/user", { headers: { apikey: ADM_KEY, Authorization: "Bearer " + admTok() } });
      if (r.status === 401 || r.status === 403) { admClear(); A2.admin = null; renderLogin(); return; }
      if (r.ok) {
        const u = await r.json();
        const md = (u && u.user_metadata) || {};
        if (md.owner_balance != null) { amt = md.owner_balance; upd = md.owner_balance_updated || ""; }
      }
    } catch (e) {}
    const el = body.querySelector("#bal-amt");
    if (el) el.innerHTML = (amt == null ? "—" : (Number(amt) || 0).toLocaleString("en-US")) + '<span>ج.م</span>';
    const d = body.querySelector("#bal-date");
    if (d) d.textContent = upd ? "آخر تحديث " + adate(upd) : "";
  }

  function renderAccount() {
    const body = document.getElementById("admin-body");
    const s = admRead() || {};
    const uname = (A2.admin && A2.admin.username) || s.username || "";
    const setup = !uname;
    body.innerHTML =
      '<div class="acct"><h3>اسم المستخدم</h3><p class="hint">ده اللي بتكتبه في خانة الدخول.</p>' +
      '<div class="f"><label for="uname">اسم المستخدم</label><input type="text" id="uname" value="' + aesc(uname) + '" autocapitalize="none"></div>' +
      '<button id="save-uname">حفظ الاسم</button></div>' +
      (setup
        ? '<div class="acct"><h3>كلمة السر</h3><p class="hint">أول مرة: اكتب اسم المستخدم وكلمة السر اللي عايزها.</p>' +
          '<div class="f"><label for="p1">كلمة السر</label><input type="password" id="p1" autocomplete="new-password"></div>' +
          '<button id="save-pass">حفظ كلمة السر</button></div>'
        : '<div class="acct"><h3>تغيير كلمة السر</h3><p class="hint">لازم تكتب الحالية الأول.</p>' +
          '<div class="f"><label for="pc">كلمة السر الحالية</label><input type="password" id="pc" autocomplete="current-password"></div>' +
          '<div class="f"><label for="p1">الجديدة</label><input type="password" id="p1" autocomplete="new-password"></div>' +
          '<div class="f"><label for="p2">تأكيد الجديدة</label><input type="password" id="p2" autocomplete="new-password"></div>' +
          '<button id="save-pass">حفظ كلمة السر</button></div>');

    body.querySelector("#save-uname").addEventListener("click", async (ev) => {
      const u = body.querySelector("#uname").value.trim();
      if (u.length < 3) { atost("الاسم قصير", true); return; }
      ev.currentTarget.disabled = true;
      try {
        const r = await admPut({ data: { username: u } });
        const cur = admRead() || {}; cur.username = (r.user_metadata && r.user_metadata.username) || u;
        admSave(cur);
        A2.admin = { username: cur.username };
        atost("الاسم اتحفظ"); renderAccount();
      } catch (e) { atost(e.message || "الحفظ فشل", true); ev.currentTarget.disabled = false; }
    });

    body.querySelector("#save-pass").addEventListener("click", async (ev) => {
      const p1 = body.querySelector("#p1").value;
      const p2 = setup ? p1 : body.querySelector("#p2").value;
      const cur = setup ? "" : body.querySelector("#pc").value;
      if (p1.length < 6) { atost("كلمة السر قصيرة (٦ على الأقل)", true); return; }
      if (p1 !== p2) { atost("كلمتين السر مش زي بعض", true); return; }
      if (!setup && !cur) { atost("اكتب كلمة السر الحالية", true); return; }
      ev.currentTarget.disabled = true;
      try {
        if (cur) {
          const chk = await fetch(ADM_URL + "/auth/v1/token?grant_type=password", {
            method: "POST", headers: { apikey: ADM_KEY, "Content-Type": "application/json" },
            body: JSON.stringify({ email: ADM_EMAIL, password: cur })
          });
          if (!chk.ok) throw new Error("كلمة السر الحالية غلط");
          const fresh = await chk.json();
          const keep = admRead() || {};
          keep.access_token = fresh.access_token; keep.refresh_token = fresh.refresh_token;
          admSave(keep);
        }
        await admPut({ password: p1 });
        const u = body.querySelector("#uname").value.trim();
        if (u) {
          const r = await admPut({ data: { username: u } });
          const keep2 = admRead() || {}; keep2.username = (r.user_metadata && r.user_metadata.username) || u;
          admSave(keep2);
          A2.admin = { username: keep2.username };
        }
        atost("كلمة السر اتحفظت"); renderAccount();
      } catch (e) { atost(e.message || "الحفظ فشل", true); ev.currentTarget.disabled = false; }
    });
  }


  function a2Render() {
    if ((location.hash || "").indexOf("#/admin") !== 0) return;
    var m = /tab=([a-z]+)/.exec(location.hash || "");
    if (m) A2.adminTab = m[1];
    if (!A2.admin) A2.admin = admRead();
    if (!A2.admin) { renderLogin(); return; }
    (async function () {
      const s = await admEnsure();
      if (!s) { A2.admin = null; renderLogin(); return; }
      A2.admin = { username: s.username || (A2.admin && A2.admin.username) || "" };
      renderAdmin();
    })();
  }
  window.addEventListener("hashchange", function () { setTimeout(a2Render, 0); });
  setTimeout(a2Render, 0);
  setTimeout(a2Render, 500);
  setTimeout(a2Render, 1500);
})();


/* ---------- build check: a cached copy asks the server which build is live ---------- */
(function () {
  var BUILD = "20261210m";
  function showBar() {
    if (document.getElementById("upd-bar")) return;
    var b = document.createElement("button");
    b.id = "upd-bar";
    b.type = "button";
    b.textContent = "فيه تحديث — اضغط للتحديث";
    b.style.cssText = "position:fixed;left:50%;transform:translateX(-50%);bottom:84px;z-index:99999;background:#1f7a4d;color:#fff;border:0;border-radius:999px;padding:12px 22px;font-weight:800;font-size:14px;font-family:inherit;box-shadow:0 10px 28px rgba(0,0,0,.5);cursor:pointer";
    b.addEventListener("click", function () {
      var base = location.href.replace(/#.*$/, "");
      base += (base.indexOf("?") === -1 ? "?" : "&") + "b=" + Date.now();
      location.replace(base + location.hash);
    });
    document.body.appendChild(b);
  }
  function check() {
    fetch("/version.json?t=" + Date.now(), { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && j.build && j.build !== BUILD) showBar(); })
      .catch(function () {});
  }
  check();
  setInterval(check, 60000);
  window.addEventListener("focus", check);
})();


/* ---------- safety: if an older renderer put its login form back, re-render ---------- */
(function () {
  function fixStale() {
    try {
      if ((location.hash || "").indexOf("#/admin") !== 0) return;
      var txt = (document.body && document.body.innerText) || "";
      if (txt.indexOf("الإيميل") !== -1 || txt.indexOf("server/set-admin") !== -1) {
        window.dispatchEvent(new HashChangeEvent("hashchange"));
      }
    } catch (e) {}
  }
  setTimeout(fixStale, 2200);
  setTimeout(fixStale, 4000);
})();
