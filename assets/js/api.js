/*
 * Data layer for the store.
 *
 * Two drivers behind one interface:
 *   - "local"    : the Node preview server in /server (JSON file + private uploads folder).
 *   - "supabase" : Postgres + Storage + Auth, for a static deploy such as GitHub Pages.
 *
 * Switch with dataSource in config.js. Prices are never taken from the browser:
 * both drivers price the order from the stored catalogue on the server side.
 */
(function () {
  const cfg = window.ELWAKEL_CONFIG || {};
  const LS_SESSION = "elwakel.admin.session";

  function qs(obj) {
    return Object.keys(obj)
      .filter((k) => obj[k] !== undefined && obj[k] !== null && obj[k] !== "")
      .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(obj[k]))
      .join("&");
  }

  async function jsonFetch(url, options) {
    const res = await fetch(url, options);
    let body = null;
    try { body = await res.json(); } catch (e) { body = null; }
    if (!res.ok) {
      const err = new Error((body && (body.error || body.message)) || "Request failed (" + res.status + ")");
      err.status = res.status;
      err.body = body;
      throw err;
    }
    return body;
  }

  /* ------------------------------------------------------------------ */
  /* local preview server                                                */
  /* ------------------------------------------------------------------ */
  /* On a static host there is no /api: say so in plain words instead of "404". */
  function localOnly(promise) {
    return promise.catch((e) => {
      const fromOurServer = e.body && typeof e.body === "object" && typeof e.body.error === "string";
      if (!fromOurServer) {
        throw new Error("الطلب أونلاين مش متاح في النسخة المنشورة. كلمنا على تيليجرام.");
      }
      throw e;
    });
  }

  const Local = {
    label: "local",

    /* On a static host (GitHub Pages) there is no /api: read the catalogue file
     * directly so the shop still renders, and let ordering say it is not open yet. */
    async getCatalog() {
      try {
        return await jsonFetch(cfg.apiBase + "/catalog");
      } catch (e) {
        return jsonFetch("data/products.json");
      }
    },

    createOrder(payload) {
      return localOnly(jsonFetch(cfg.apiBase + "/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }));
    },

    lookupOrder(orderNo, phone) {
      return localOnly(jsonFetch(cfg.apiBase + "/orders/status?" + qs({ order: orderNo, phone: phone })));
    },

    async adminLogin(email, password) {
      const r = await jsonFetch(cfg.apiBase + "/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email, password: password })
      });
      return r;
    },

    async adminLogout() {
      try { await jsonFetch(cfg.apiBase + "/admin/logout", { method: "POST" }); } catch (e) {}
    },

    adminSession() {
      return jsonFetch(cfg.apiBase + "/admin/session");
    },

    adminOrders() {
      return jsonFetch(cfg.apiBase + "/admin/orders");
    },

    adminSetStatus(orderNo, status) {
      return jsonFetch(cfg.apiBase + "/admin/orders/" + encodeURIComponent(orderNo), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: status })
      });
    },

    adminSaveCatalog(catalog) {
      return jsonFetch(cfg.apiBase + "/admin/catalog", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(catalog)
      });
    },

    receiptUrl(order) {
      return order.receipt_url || "";
    },

    lookupThread(orderNo, phone) {
      return jsonFetch(cfg.apiBase + "/thread?" + qs({ order: orderNo, phone: phone }));
    },

    sendMessage(payload) {
      return localOnly(jsonFetch(cfg.apiBase + "/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }));
    },

    adminThreads() {
      return jsonFetch(cfg.apiBase + "/admin/threads");
    },

    adminThread(id) {
      return jsonFetch(cfg.apiBase + "/admin/threads/" + encodeURIComponent(id));
    },

    adminReply(id, body) {
      return jsonFetch(cfg.apiBase + "/admin/threads/" + encodeURIComponent(id) + "/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: body })
      });
    }
  };

  /* ------------------------------------------------------------------ */
  /* supabase (static hosting)                                           */
  /* ------------------------------------------------------------------ */
  const sb = cfg.supabase || {};

  function sbHeaders(token) {
    const h = { apikey: sb.anonKey, "Content-Type": "application/json" };
    h.Authorization = "Bearer " + (token || sb.anonKey);
    return h;
  }

  function sbToken() {
    try {
      const raw = sessionStorage.getItem(LS_SESSION);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (!s.access_token || (s.expires_at && Date.now() > s.expires_at)) return null;
      return s.access_token;
    } catch (e) { return null; }
  }

  function dataUrlToBlob(dataUrl) {
    const parts = String(dataUrl).split(",");
    const mime = (parts[0].match(/:(.*?);/) || [])[1] || "image/jpeg";
    const bin = atob(parts[1] || "");
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  const Supabase = {
    label: "supabase",

    async getCatalog() {
      const rows = await jsonFetch(sb.url + "/rest/v1/catalog?id=eq.1&select=data", { headers: sbHeaders() });
      return (rows && rows[0] && rows[0].data) || null;
    },

    async createOrder(payload) {
      // 1. receipt first, into the private bucket, so a failed insert leaves no order behind
      let receiptPath = null;
      if (payload.receipt && payload.receipt.dataUrl) {
        const blob = dataUrlToBlob(payload.receipt.dataUrl);
        const ext = blob.type === "image/png" ? "png" : "jpg";
        const name = "receipts/" + Date.now() + "-" + Math.random().toString(36).slice(2, 9) + "." + ext;
        const up = await fetch(sb.url + "/storage/v1/object/" + sb.bucket + "/" + name, {
          method: "POST",
          headers: {
            apikey: sb.anonKey,
            Authorization: "Bearer " + sb.anonKey,
            "Content-Type": blob.type,
            "x-upsert": "false"
          },
          body: blob
        });
        if (!up.ok) throw new Error("تعذر رفع صورة الإيصال. جرّب تاني.");
        receiptPath = name;
      }
      // 2. order created by a database function that prices it from the catalogue
      const rows = await jsonFetch(sb.url + "/rest/v1/rpc/create_order", {
        method: "POST",
        headers: sbHeaders(),
        body: JSON.stringify({
          p_product_id: payload.product_id,
          p_tier_id: payload.tier_id,
          p_name: payload.name,
          p_phone: payload.phone,
          p_extra: payload.extra || "",
          p_note: payload.note || "",
          p_receipt_path: receiptPath
        })
      });
      return Array.isArray(rows) ? rows[0] : rows;
    },

    async lookupOrder(orderNo, phone) {
      const rows = await jsonFetch(sb.url + "/rest/v1/rpc/lookup_order", {
        method: "POST",
        headers: sbHeaders(),
        body: JSON.stringify({ p_order_no: orderNo, p_phone: phone })
      });
      return Array.isArray(rows) ? rows[0] || null : rows;
    },

    async adminLogin(email, password) {
      const r = await jsonFetch(sb.url + "/auth/v1/token?grant_type=password", {
        method: "POST",
        headers: { apikey: sb.anonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ email: email, password: password })
      });
      const session = {
        access_token: r.access_token,
        refresh_token: r.refresh_token,
        email: r.user && r.user.email,
        expires_at: Date.now() + (r.expires_in || 3600) * 1000
      };
      sessionStorage.setItem(LS_SESSION, JSON.stringify(session));
      return session;
    },

    async adminLogout() {
      const token = sbToken();
      sessionStorage.removeItem(LS_SESSION);
      if (token) {
        try {
          await fetch(sb.url + "/auth/v1/logout", { method: "POST", headers: sbHeaders(token) });
        } catch (e) {}
      }
    },

    async adminSession() {
      const token = sbToken();
      if (!token) return null;
      const u = await jsonFetch(sb.url + "/auth/v1/user", { headers: sbHeaders(token) });
      return u && u.email ? { email: u.email } : null;
    },

    adminOrders() {
      return jsonFetch(sb.url + "/rest/v1/orders?select=*&order=created_at.desc&limit=200", {
        headers: sbHeaders(sbToken())
      });
    },

    async adminSetStatus(orderNo, status) {
      return jsonFetch(sb.url + "/rest/v1/orders?order_no=eq." + encodeURIComponent(orderNo), {
        method: "PATCH",
        headers: Object.assign(sbHeaders(sbToken()), { Prefer: "return=representation" }),
        body: JSON.stringify({ status: status, updated_at: new Date().toISOString() })
      });
    },

    async adminSaveCatalog(catalog) {
      return jsonFetch(sb.url + "/rest/v1/catalog?id=eq.1", {
        method: "PATCH",
        headers: Object.assign(sbHeaders(sbToken()), { Prefer: "return=representation" }),
        body: JSON.stringify({ data: catalog, updated_at: new Date().toISOString() })
      });
    },

    async receiptUrl(order) {
      if (!order.receipt_path) return "";
      const r = await jsonFetch(sb.url + "/storage/v1/object/sign/" + sb.bucket + "/" + order.receipt_path, {
        method: "POST",
        headers: sbHeaders(sbToken()),
        body: JSON.stringify({ expiresIn: 600 })
      });
      if (!r || !r.signedURL) return "";
      return sb.url + "/storage/v1" + r.signedURL;
    },

    async lookupThread(orderNo, phone) {
      const rows = await jsonFetch(sb.url + "/rest/v1/rpc/lookup_thread", {
        method: "POST",
        headers: sbHeaders(),
        body: JSON.stringify({ p_order_no: orderNo, p_phone: phone })
      });
      return Array.isArray(rows) ? rows[0] || null : rows;
    },

    async sendMessage(payload) {
      const rows = await jsonFetch(sb.url + "/rest/v1/rpc/post_message", {
        method: "POST",
        headers: sbHeaders(),
        body: JSON.stringify({ p_order_no: payload.order_no, p_phone: payload.phone, p_body: payload.body })
      });
      return Array.isArray(rows) ? rows[0] : rows;
    },

    adminThreads() {
      return jsonFetch(sb.url + "/rest/v1/threads?select=*&order=updated_at.desc&limit=200", {
        headers: sbHeaders(sbToken())
      });
    },

    async adminThread(id) {
      const t = await jsonFetch(sb.url + "/rest/v1/threads?id=eq." + encodeURIComponent(id) + "&select=*", {
        headers: sbHeaders(sbToken())
      });
      const msgs = await jsonFetch(sb.url + "/rest/v1/messages?thread_id=eq." + encodeURIComponent(id) + "&select=*&order=at.asc", {
        headers: sbHeaders(sbToken())
      });
      const thread = (t && t[0]) || {};
      thread.messages = msgs || [];
      if (thread.unread_admin) {
        try {
          await jsonFetch(sb.url + "/rest/v1/threads?id=eq." + encodeURIComponent(id), {
            method: "PATCH",
            headers: sbHeaders(sbToken()),
            body: JSON.stringify({ unread_admin: 0 })
          });
        } catch (e) {}
      }
      return thread;
    },

    async adminReply(id, body) {
      return jsonFetch(sb.url + "/rest/v1/messages", {
        method: "POST",
        headers: Object.assign(sbHeaders(sbToken()), { Prefer: "return=representation" }),
        body: JSON.stringify({ thread_id: id, from: "store", body: body })
      });
    }
  };

  window.API = cfg.dataSource === "supabase" ? Supabase : Local;
})();
