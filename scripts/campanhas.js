/* =========================================================================
 * Verificador de Campanhas — Meta / Facebook
 * Chat simples que consulta a Graph API (Marketing API) direto do navegador.
 *
 * Como funciona:
 *   - Você informa um token de acesso (permissão ads_read) e o ID da conta.
 *   - A página busca suas campanhas + métricas (insights) via Graph API.
 *   - O "chat" interpreta perguntas em português por palavras-chave e responde
 *     usando os dados já carregados (não envia seus dados a terceiros).
 *
 * Observações de segurança:
 *   - O token fica apenas no SEU navegador (localStorage) e vai direto para a
 *     Graph API do Facebook. Use um token de curta duração quando possível.
 *   - Por ser 100% frontend, não há servidor intermediário guardando nada.
 * ========================================================================= */

const GRAPH_VERSION = "v19.0";
const STORE_KEY = "metaCampanhasCfg";

const el = (id) => document.getElementById(id);
const chat = el("chat");

let state = {
    token: "",
    account: "",
    preset: "last_7d",
    campaigns: [],   // [{id,name,status,effective_status,daily_budget,...}]
    insights: {},    // id -> {spend,impressions,reach,clicks,cpc,ctr,actions,...}
    loadedAt: null,
};

/* ----------------------------- UI helpers ------------------------------ */

function addMsg(html, who = "bot") {
    const div = document.createElement("div");
    div.className = "msg " + who;
    div.innerHTML = html;
    chat.appendChild(div);
    chat.scrollTop = chat.scrollHeight;
    return div;
}

function brl(v) {
    const n = Number(v || 0);
    return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
function num(v) {
    return Number(v || 0).toLocaleString("pt-BR");
}
function pct(v) {
    return Number(v || 0).toLocaleString("pt-BR", { maximumFractionDigits: 2 }) + "%";
}

function statusPill(eff) {
    const s = (eff || "").toUpperCase();
    if (s === "ACTIVE") return '<span class="pill on">ativa</span>';
    if (s === "PAUSED") return '<span class="pill off">pausada</span>';
    if (s.includes("DISAPPROVED") || s.includes("DENIED"))
        return '<span class="pill off">reprovada</span>';
    if (s.includes("PENDING") || s.includes("REVIEW"))
        return '<span class="pill warn">em revisão</span>';
    if (s.includes("LIMIT") || s.includes("INSUFFICIENT"))
        return '<span class="pill warn">' + s.toLowerCase() + '</span>';
    return '<span class="pill off">' + (s.toLowerCase() || "—") + "</span>";
}

/* ----------------------------- Graph API ------------------------------- */

async function graph(path, params = {}) {
    const url = new URL(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`);
    url.searchParams.set("access_token", state.token);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await fetch(url);
    const data = await res.json();
    if (data.error) {
        throw new Error(`${data.error.message} (código ${data.error.code})`);
    }
    return data;
}

async function loadAll() {
    // 1) Campanhas
    const camp = await graph(`${state.account}/campaigns`, {
        fields: "id,name,status,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time",
        limit: 200,
    });
    state.campaigns = camp.data || [];

    // 2) Insights por campanha (no período escolhido)
    const ins = await graph(`${state.account}/insights`, {
        level: "campaign",
        date_preset: state.preset,
        fields: "campaign_id,spend,impressions,reach,clicks,cpc,ctr,cpm,actions",
        limit: 500,
    });
    state.insights = {};
    for (const row of ins.data || []) {
        state.insights[row.campaign_id] = row;
    }
    state.loadedAt = new Date();
}

/* --------------------------- Agregações -------------------------------- */

function actionValue(row, types) {
    if (!row || !row.actions) return 0;
    return row.actions
        .filter((a) => types.includes(a.action_type))
        .reduce((s, a) => s + Number(a.value || 0), 0);
}

function totals() {
    const t = { spend: 0, impressions: 0, reach: 0, clicks: 0, conversions: 0 };
    for (const c of state.campaigns) {
        const r = state.insights[c.id];
        if (!r) continue;
        t.spend += Number(r.spend || 0);
        t.impressions += Number(r.impressions || 0);
        t.reach += Number(r.reach || 0);
        t.clicks += Number(r.clicks || 0);
        t.conversions += actionValue(r, [
            "purchase",
            "offsite_conversion.fb_pixel_purchase",
            "onsite_conversion.purchase",
            "lead",
            "offsite_conversion.fb_pixel_lead",
        ]);
    }
    t.ctr = t.impressions ? (t.clicks / t.impressions) * 100 : 0;
    t.cpc = t.clicks ? t.spend / t.clicks : 0;
    return t;
}

function withMetrics() {
    return state.campaigns.map((c) => {
        const r = state.insights[c.id] || {};
        return {
            ...c,
            spend: Number(r.spend || 0),
            impressions: Number(r.impressions || 0),
            reach: Number(r.reach || 0),
            clicks: Number(r.clicks || 0),
            cpc: Number(r.cpc || 0),
            ctr: Number(r.ctr || 0),
            conversions: actionValue(r, [
                "purchase",
                "offsite_conversion.fb_pixel_purchase",
                "onsite_conversion.purchase",
                "lead",
                "offsite_conversion.fb_pixel_lead",
            ]),
        };
    });
}

/* ----------------------- Tabelas de resposta --------------------------- */

function tableStatus(list) {
    if (!list.length) return "Nenhuma campanha encontrada.";
    let h = "<table><tr><th>Campanha</th><th>Status</th><th>Objetivo</th></tr>";
    for (const c of list) {
        h += `<tr><td>${c.name}</td><td>${statusPill(c.effective_status)}</td><td>${c.objective || "—"}</td></tr>`;
    }
    return h + "</table>";
}

function tableMetrics(list) {
    if (!list.length) return "Nenhuma campanha com dados no período.";
    let h = "<table><tr><th>Campanha</th><th>Gasto</th><th>Impr.</th><th>Cliques</th><th>CTR</th><th>CPC</th><th>Conv.</th></tr>";
    for (const c of list) {
        h += `<tr><td>${c.name}</td><td>${brl(c.spend)}</td><td>${num(c.impressions)}</td><td>${num(c.clicks)}</td><td>${pct(c.ctr)}</td><td>${brl(c.cpc)}</td><td>${num(c.conversions)}</td></tr>`;
    }
    return h + "</table>";
}

/* ------------------------ Interpretação (NLU) -------------------------- */

function answer(qRaw) {
    const q = qRaw
        .toLowerCase()
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, ""); // remove acentos

    const has = (...ws) => ws.some((w) => q.includes(w));

    if (!state.token || !state.account) {
        return "Antes de tudo, clique em ⚙ Configurar e informe seu token de acesso e o ID da conta de anúncios. 🙂";
    }
    if (!state.campaigns.length && !state.loadedAt) {
        return "Ainda não carreguei seus dados. Clique em <b>Conectar</b> no painel de configuração.";
    }

    if (has("ajuda", "o que voce", "como funciona", "comandos", "help")) {
        return [
            "Posso te ajudar a verificar suas campanhas. Experimente perguntar:",
            "• <i>quais campanhas estão ativas / pausadas / reprovadas</i>",
            "• <i>quanto gastei</i> / <i>gasto total</i>",
            "• <i>alcance e impressões</i>",
            "• <i>cliques, CTR e CPC</i>",
            "• <i>conversões / resultados</i>",
            "• <i>qual a melhor / pior campanha</i>",
            "• <i>resumo geral</i>",
            "• <i>atualizar dados</i>",
        ].join("\n");
    }

    if (has("atualiz", "recarreg", "refresh", "puxar de novo")) {
        connect();
        return "Atualizando os dados do período selecionado...";
    }

    // Status
    if (has("ativa", "rodando", "no ar")) {
        const list = state.campaigns.filter(
            (c) => (c.effective_status || "").toUpperCase() === "ACTIVE"
        );
        return `Você tem <b>${list.length}</b> campanha(s) ativa(s):` + tableStatus(list);
    }
    if (has("pausad", "parad", "desativ")) {
        const list = state.campaigns.filter(
            (c) => (c.effective_status || "").toUpperCase() === "PAUSED"
        );
        return `Você tem <b>${list.length}</b> campanha(s) pausada(s):` + tableStatus(list);
    }
    if (has("reprovad", "negad", "rejeitad", "problema", "erro", "revisao", "revisão")) {
        const list = state.campaigns.filter((c) => {
            const s = (c.effective_status || "").toUpperCase();
            return s !== "ACTIVE" && s !== "PAUSED";
        });
        if (!list.length) return "✅ Nenhuma campanha com problema, reprovação ou em revisão.";
        return `⚠️ ${list.length} campanha(s) precisam de atenção:` + tableStatus(list);
    }
    if (has("status", "situacao", "estado")) {
        return "Status atual de todas as campanhas:" + tableStatus(state.campaigns);
    }

    // Métricas agregadas
    const t = totals();

    if (has("gast", "custo", "invest", "quanto pag", "orcamento", "orçamento")) {
        return `No período selecionado você gastou <b>${brl(t.spend)}</b> em ${state.campaigns.length} campanha(s).` +
            tableMetrics(withMetrics().filter((c) => c.spend > 0).sort((a, b) => b.spend - a.spend));
    }
    if (has("alcance", "impress", "pessoas", "visualiz")) {
        return `Alcance total: <b>${num(t.reach)}</b> pessoas — <b>${num(t.impressions)}</b> impressões.`;
    }
    if (has("clique", "cpc", "ctr", "trafego", "tráfego")) {
        return `Cliques: <b>${num(t.clicks)}</b> · CTR médio: <b>${pct(t.ctr)}</b> · CPC médio: <b>${brl(t.cpc)}</b>.`;
    }
    if (has("conver", "resultado", "venda", "lead", "compra")) {
        const cpa = t.conversions ? t.spend / t.conversions : 0;
        return `Conversões registradas: <b>${num(t.conversions)}</b>` +
            (t.conversions ? ` · custo por resultado: <b>${brl(cpa)}</b>` : "") + ".";
    }

    // Rankings
    if (has("melhor", "top", "mais resultado", "mais convers")) {
        const list = withMetrics()
            .filter((c) => c.spend > 0)
            .sort((a, b) => (b.conversions - a.conversions) || (b.clicks - a.clicks));
        if (!list.length) return "Sem dados suficientes para ranquear no período.";
        return `🏆 Melhor desempenho: <b>${list[0].name}</b>.` + tableMetrics(list.slice(0, 5));
    }
    if (has("pior", "menor desempenho", "gastando mais", "caro", "desperd")) {
        const list = withMetrics()
            .filter((c) => c.spend > 0)
            .sort((a, b) => (b.cpc - a.cpc));
        if (!list.length) return "Sem dados suficientes para ranquear no período.";
        return `⚠️ CPC mais alto: <b>${list[0].name}</b> (${brl(list[0].cpc)}).` + tableMetrics(list.slice(0, 5));
    }

    // Resumo / listar tudo
    if (has("resumo", "geral", "relatorio", "relatório", "panorama", "overview", "dashboard")) {
        const ativas = state.campaigns.filter(
            (c) => (c.effective_status || "").toUpperCase() === "ACTIVE"
        ).length;
        return [
            `<b>📊 Resumo do período</b>`,
            `Campanhas: ${state.campaigns.length} (${ativas} ativa(s))`,
            `Gasto: ${brl(t.spend)} · Alcance: ${num(t.reach)} · Impressões: ${num(t.impressions)}`,
            `Cliques: ${num(t.clicks)} · CTR: ${pct(t.ctr)} · CPC: ${brl(t.cpc)} · Conversões: ${num(t.conversions)}`,
        ].join("\n") + tableMetrics(withMetrics().sort((a, b) => b.spend - a.spend));
    }
    if (has("listar", "todas", "minhas campanhas", "quais campanhas")) {
        return "Suas campanhas:" + tableMetrics(withMetrics().sort((a, b) => b.spend - a.spend));
    }

    return 'Não entendi muito bem 🤔. Digite <b>ajuda</b> para ver o que posso responder, ou pergunte sobre status, gasto, cliques, conversões ou resumo.';
}

/* ----------------------------- Conexão --------------------------------- */

async function connect() {
    state.token = el("token").value.trim();
    state.account = el("account").value.trim();
    state.preset = el("preset").value;

    if (!state.token || !state.account) {
        addMsg("Informe o token e o ID da conta de anúncios para conectar.");
        return;
    }
    if (!state.account.startsWith("act_")) {
        state.account = "act_" + state.account.replace(/[^0-9]/g, "");
        el("account").value = state.account;
    }

    // Salva (apenas localmente) para não digitar de novo
    localStorage.setItem(
        STORE_KEY,
        JSON.stringify({ token: state.token, account: state.account, preset: state.preset })
    );
    el("acctLabel").textContent = state.account;

    const loading = addMsg("⏳ Conectando ao Meta e carregando suas campanhas...");
    try {
        await loadAll();
        loading.innerHTML =
            `✅ Conectado! Carreguei <b>${state.campaigns.length}</b> campanha(s) ` +
            `(período: ${el("preset").options[el("preset").selectedIndex].text}).<br>` +
            `Pergunte algo abaixo ou clique numa sugestão. Digite <b>ajuda</b> se precisar.`;
        el("config").classList.add("hidden");
    } catch (e) {
        loading.innerHTML =
            `❌ Não consegui conectar: <b>${e.message}</b><br>` +
            `Verifique se o token tem a permissão <code>ads_read</code>, se não expirou, e se o ID da conta está correto.`;
    }
}

/* ------------------------------ Eventos -------------------------------- */

el("connect").addEventListener("click", connect);
el("toggleConfig").addEventListener("click", () =>
    el("config").classList.toggle("hidden")
);

el("composer").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = el("input").value.trim();
    if (!text) return;
    addMsg(text, "user");
    el("input").value = "";
    setTimeout(() => addMsg(answer(text)), 150);
});

const SUGGESTIONS = [
    "Campanhas ativas",
    "Quanto gastei?",
    "Cliques e CPC",
    "Conversões",
    "Resumo geral",
    "Alguma reprovada?",
];
const sugBox = el("suggestions");
for (const s of SUGGESTIONS) {
    const span = document.createElement("span");
    span.textContent = s;
    span.addEventListener("click", () => {
        addMsg(s, "user");
        setTimeout(() => addMsg(answer(s)), 150);
    });
    sugBox.appendChild(span);
}

/* ---------------------------- Inicialização ---------------------------- */

(function init() {
    addMsg(
        "👋 Olá! Sou seu verificador de campanhas do <b>Meta / Facebook</b>.<br>" +
        "Clique em <b>⚙ Configurar</b>, informe seu token de acesso (permissão <code>ads_read</code>) " +
        "e o ID da conta de anúncios, depois clique em <b>Conectar</b>.<br>" +
        "Seus dados ficam só no seu navegador e vão direto para a Graph API do Facebook."
    );
    try {
        const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "null");
        if (saved) {
            el("token").value = saved.token || "";
            el("account").value = saved.account || "";
            if (saved.preset) el("preset").value = saved.preset;
            el("acctLabel").textContent = saved.account || "—";
        }
    } catch (_) {}
})();
