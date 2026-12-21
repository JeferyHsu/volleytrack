/* Browser UI. No network calls are needed to record a match. */
"use strict";

const app = document.querySelector("#app");
const storageStatus = document.querySelector("#storage-status");
const storageKey = "volleytrack.github-pages.match.v1";
const { Match, RuleError, actions, servingAction } = Volley;
let match = null;
let activeTab = "log";
let keepSubstitutionOpen = false;
let lastEventTeam = 0;
let lastSubTeam = 0;
let saveAvailable = true;
let initialError = "";

try {
  const backup = localStorage.getItem(storageKey);
  if (backup) match = Match.restore(backup);
} catch (error) {
  initialError = error instanceof RuleError ? "自動儲存的比賽無法載入，可從 JSON 備份還原。" : "";
  saveAvailable = Boolean(initialError);
}

function safe(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function options(items, selected) {
  return items.map(([value, label]) =>
    '<option value="' + safe(value) + '"' + (value === selected ? " selected" : "") +
    ">" + safe(label) + "</option>").join("");
}

function select(label, name, items, selected, required = false) {
  return '<label>' + safe(label) + '<select name="' + name + '"' + (required ? " required" : "") +
    ">" + options(items, selected) + "</select></label>";
}

function teamOptions(names) {
  return names.map((name, team) => [team, name]);
}

function playerOptions(players) {
  return players.map(([number, name]) => [number, "#" + number + " " + name]);
}

function lineupsMarkup(names, rosters, selected) {
  return names.map((name, team) => '<fieldset class="lineup-team"><legend>' + safe(name) +
    '先發</legend><div class="positions">' + selected[team].map((number, index) =>
      select("P" + (index + 1), "p-" + team + "-" + index, playerOptions(rosters[team]), number)).join("") +
    "</div></fieldset>").join("");
}

function readLineups(form) {
  return [0, 1].map(team => Array.from({ length: 6 }, (_, position) =>
    Number(form.elements["p-" + team + "-" + position].value)));
}

function setNotice(form, message = "") {
  const alert = form.querySelector("[data-error]");
  alert.textContent = message;
  alert.hidden = !message;
  if (message) alert.focus();
}

const alertMarkup = '<p class="notice error" data-error role="alert" tabindex="-1" hidden></p>';

function persist() {
  try {
    if (match) localStorage.setItem(storageKey, match.backup());
    else localStorage.removeItem(storageKey);
    saveAvailable = true;
  } catch {
    saveAvailable = false;
  }
  updateStorageStatus();
}

function updateStorageStatus() {
  storageStatus.textContent = saveAvailable ? "比賽儲存在此瀏覽器" : "請下載 JSON 保存比賽";
}

function openMatch(next) {
  match = next;
  initialError = "";
  activeTab = "log";
  lastEventTeam = 0;
  lastSubTeam = 0;
  keepSubstitutionOpen = false;
  persist();
  render();
}

function renderSetup() {
  app.innerHTML = `
    <section class="setup-hero">
      <div><h1>建立比賽</h1><p>登錄兩隊名單，依照實際輪轉順序指定 P1 至 P6。</p></div>
      <button id="demo" type="button" class="primary">載入五分範例賽</button>
    </section>
    <details class="panel restore"><summary>從 JSON 備份繼續</summary>
      <form id="restore"><div class="file-row"><label>比賽備份<input name="backup" type="file" accept=".json,application/json" required></label>
      <button type="submit">載入備份</button></div>${alertMarkup}</form>
    </details>
    ${initialError ? '<p class="notice error">' + safe(initialError) + '</p>' : ''}
    <form id="setup" class="panel">
      <h2>球員名單與先發</h2>
      <div class="two-columns">${Volley.demoNames.map((name, team) => `
        <div><label>${team === 0 ? "A 隊" : "B 隊"}隊名<input name="name-${team}" maxlength="24" value="${safe(name)}" required></label>
        <label>名單（每列一位，背號,姓名）<textarea name="roster-${team}" rows="8" required>${safe(
          Volley.demoRosters[team].map(player => player.join(",")).join("\n")
        )}</textarea></label></div>`).join("")}</div>
      <div class="lineup-intro"><span>修改名單後，可更新先發選項。</span><button type="button" id="refresh-lineups">更新先發選項</button></div>
      <div id="lineups" class="two-columns">${lineupsMarkup(Volley.demoNames, Volley.demoRosters,
        Volley.demoRosters.map(players => players.slice(0, 6).map(([n]) => n)))}</div>
      <div class="settings">
        ${select("賽制", "format", [[3, "三局兩勝"], [5, "五局三勝"], [1, "單局練習"]], 3)}
        ${select("第一局先發球", "first-serve", [[0, "A 隊"], [1, "B 隊"]], 0)}
        <label id="practice-setting" hidden>練習局目標分<input name="target" type="number" min="3" max="25" value="15"></label>
      </div>
      ${alertMarkup}<button class="primary" type="submit">開始比賽</button>
    </form>`;

  const form = app.querySelector("#setup");
  const teams = () => ({
    names: [0, 1].map(team => form.elements["name-" + team].value.trim()),
    rosters: [0, 1].map(team => Volley.roster(form.elements["roster-" + team].value)),
  });
  form.querySelector("#refresh-lineups").addEventListener("click", () => {
    try {
      const { names, rosters } = teams();
      const previous = readLineups(form);
      const next = rosters.map((players, team) => {
        const numbers = players.map(([number]) => number);
        const valid = previous[team].filter((number, index, list) => numbers.includes(number) && list.indexOf(number) === index);
        return [...valid, ...numbers.filter(number => !valid.includes(number))].slice(0, 6);
      });
      form.querySelector("#lineups").innerHTML = lineupsMarkup(names, rosters, next);
      setNotice(form);
    } catch (error) {
      handleRuleError(form, error);
    }
  });
  form.elements.format.addEventListener("change", () => {
    app.querySelector("#practice-setting").hidden = Number(form.elements.format.value) !== 1;
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    try {
      const best_of = Number(form.elements.format.value);
      openMatch(new Match({ ...teams(), lineups: readLineups(form), serve: Number(form.elements["first-serve"].value),
        best_of, practice_target: best_of === 1 ? Number(form.elements.target.value) : 15 }));
    } catch (error) {
      handleRuleError(form, error);
    }
  });
  app.querySelector("#demo").addEventListener("click", () => openMatch(Volley.demo()));
  app.querySelector("#restore").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const file = form.elements.backup.files[0];
    form.querySelector("button").disabled = true;
    try {
      if (file.size > Volley.backupLimit) throw new RuleError("備份過大，請使用 2 MB 以下的檔案。");
      const restored = Match.restore(await file.text());
      if (form.isConnected) openMatch(restored);
    } catch (error) {
      if (form.isConnected) setNotice(form, error instanceof RuleError ? error.message : "無法讀取此檔案。");
    } finally {
      form.querySelector("button").disabled = false;
    }
  });
}

function scoreMarkup() {
  const { state } = match;
  const teamScore = team => '<div class="score-team team-' + team + '"><span>' + safe(match.config.names[team]) +
    '</span><strong id="score-' + team + '">' + String(state.score[team]).padStart(2, "0") +
    "</strong><small>" + (state.serve === team && state.setWinner === null ? "發球權" : "&nbsp;") + "</small></div>";
  return '<section class="scoreboard" aria-label="目前比分" aria-live="polite">' + teamScore(0) +
    '<div class="score-center">第 ' + state.number + ' 局 · ' + match.target() + ' 分制<strong>勝局 ' +
    state.sets.join(" : ") + "</strong></div>" + teamScore(1) + "</section>";
}

function courtMarkup(team) {
  const { state } = match;
  return '<div class="court team-' + team + '"><div class="net">' + safe(match.config.names[team]) +
    ' · 網前</div><div class="court-grid">' + [4, 3, 2, 5, 6, 1].map(position => {
      const serving = position === 1 && state.setWinner === null && state.serve === team;
      return '<div class="player' + (serving ? " serving" : "") + '"><small>P' + position +
        (serving ? " · 發球" : "") + "</small><strong>" + safe(match.label(team, state.lineups[team][position - 1])) +
        "</strong></div>";
    }).join("") + "</div></div>";
}

function renderMatch() {
  const { state, config } = match;
  const done = state.setWinner !== null;
  const winner = state.matchWinner === null ?
    (done ? config.names[state.setWinner] + "贏得第 " + state.number + " 局。" : "") :
    config.names[state.matchWinner] + "贏得比賽。";
  app.innerHTML = scoreMarkup() + (winner ? '<p class="notice success" role="status">' + safe(winner) + '</p>' : "") + `
    <div class="match-grid">
      <section class="panel">
        <h1>即時輪轉站位</h1><p class="hint">兩隊皆採各自面向球網的視角。</p>
        <div class="two-columns courts">${courtMarkup(0)}${courtMarkup(1)}</div>
      </section>
      <section class="panel controls">
        ${done ? '<h2>比賽操作</h2>' : `
          <h2>記錄回合</h2>
          <form id="rally">
            ${select("事件隊伍", "team", teamOptions(config.names), lastEventTeam)}
            <div id="rally-fields"></div>${alertMarkup}
            <button class="primary wide" type="submit">記錄回合</button>
          </form>
          <details id="substitution" ${keepSubstitutionOpen ? "open" : ""}><summary>一般替補</summary>
            <form id="sub">${select("替補隊伍", "team", teamOptions(config.names), lastSubTeam)}
              <div id="sub-fields"></div>${alertMarkup}<button type="submit">確認替補</button>
            </form>
          </details>`}
        <button id="undo" class="wide" type="button" ${match.events.length ? "" : "disabled"}>撤銷上一筆</button>
      </section>
    </div>
    ${done && state.matchWinner === null ? nextSetMarkup() : ""}
    <section class="panel records">
      <div class="tab-list" aria-label="比賽紀錄">
        <button type="button" data-tab="log">逐球紀錄</button>
        <button type="button" data-tab="stats">球員貢獻</button>
        <button type="button" data-tab="export">匯出與備份</button>
      </div>
      <div id="tab-content"></div>
    </section>
    <details class="panel restore"><summary>結束紀錄並回到設定</summary>
      <p class="hint">返回前可先下載 JSON 備份。返回後會清除這場自動儲存的比賽。</p>
      <button id="restart" type="button">回到設定</button>
    </details>`;

  if (!done) bindMatchControls();
  const nextSet = app.querySelector("#next-set");
  if (nextSet) nextSet.addEventListener("submit", event => {
    event.preventDefault();
    record(nextSet, "next", { team: Number(nextSet.elements.team.value), lineups: readLineups(nextSet) });
  });
  app.querySelector("#undo").addEventListener("click", () => {
    match.undo();
    persist();
    render();
    app.querySelector("#undo").focus();
  });
  app.querySelector("#restart").addEventListener("click", () => {
    if (window.confirm("清除這場比賽並回到設定？")) openMatch(null);
  });
  app.querySelectorAll("[data-tab]").forEach(button => button.addEventListener("click", () => {
    activeTab = button.dataset.tab;
    renderTab();
  }));
  renderTab();
}

function nextSetMarkup() {
  const { state, config } = match;
  const serve = state.number % 2 ? 1 - config.serve : config.serve;
  const deciding = state.number + 1 === config.best_of;
  return `<form class="panel" id="next-set"><h2>設定第 ${state.number + 1} 局</h2>
    ${deciding ? '<p class="hint">決勝局依現場擲幣結果設定發球隊伍。</p>' : ""}
    ${select("本局先發球", "team", teamOptions(config.names), serve)}
    <div class="two-columns">${lineupsMarkup(config.names, config.rosters, state.starters)}</div>
    ${alertMarkup}<button class="primary" type="submit">開始下一局</button></form>`;
}

function bindMatchControls() {
  const rally = app.querySelector("#rally");
  const sub = app.querySelector("#sub");
  const substituteDetails = app.querySelector("#substitution");

  function rallyOptions() {
    lastEventTeam = Number(rally.elements.team.value);
    const available = [...actions.keys()].filter(action =>
      (!servingAction(action) || match.state.serve === lastEventTeam) &&
      (action !== "接發失誤" || match.state.serve !== lastEventTeam));
    rally.querySelector("#rally-fields").innerHTML = select("回合結果", "action", available.map(action => [action, action]),
      available[0]) + '<div id="rally-player"></div><p class="hint" id="rally-impact"></p>';
    rally.elements.action.addEventListener("change", playerOptionsForRally);
    playerOptionsForRally();
  }

  function playerOptionsForRally() {
    const action = rally.elements.action.value;
    const [earned, individual] = actions.get(action);
    const team = lastEventTeam;
    const lineup = match.state.lineups[team];
    const playerField = rally.querySelector("#rally-player");
    playerField.innerHTML = servingAction(action) ? '<p class="hint">目前發球員為 ' + safe(match.label(team, lineup[0])) + "。</p>" :
      individual ? select("記錄球員", "player", [["", "請選擇當下球員"], ...lineup.map(n => [n, match.label(team, n)])], "", true) : "";
    const winner = earned ? team : 1 - team;
    rally.querySelector("#rally-impact").textContent = match.config.names[winner] + " +1 分，" +
      (winner === match.state.serve ? "維持發球權。" : "取得發球權並輪轉。");
    setNotice(rally);
  }

  function subOptions() {
    lastSubTeam = Number(sub.elements.team.value);
    const team = lastSubTeam;
    const lineup = match.state.lineups[team];
    const bench = [...match.players[team].keys()].filter(n => !lineup.includes(n));
    sub.querySelector("#sub-fields").innerHTML = '<p class="hint">本局已使用 ' +
      match.state.substitutionLog[team].length + " / 6 次一般替補。</p>" + (bench.length ?
      '<div class="two-columns">' +
        select("下場球員", "player", lineup.map(n => [n, match.label(team, n)]), lineup[0]) +
        select("上場球員", "incoming", bench.map(n => [n, match.label(team, n)]), bench[0]) +
      "</div>" : '<p class="hint">該隊登錄球員目前皆在場上。</p>');
    sub.querySelector("button").disabled = !bench.length || match.state.substitutionLog[team].length >= 6;
    setNotice(sub);
  }

  rally.elements.team.addEventListener("change", rallyOptions);
  rally.addEventListener("submit", event => {
    event.preventDefault();
    const action = rally.elements.action.value;
    const player = servingAction(action) ? match.state.lineups[lastEventTeam][0] :
      (rally.elements.player ? Number(rally.elements.player.value) : null);
    keepSubstitutionOpen = substituteDetails.open;
    record(rally, "rally", { team: lastEventTeam, action, player });
  });
  sub.elements.team.addEventListener("change", subOptions);
  sub.addEventListener("submit", event => {
    event.preventDefault();
    keepSubstitutionOpen = substituteDetails.open;
    record(sub, "sub", { team: lastSubTeam, player: Number(sub.elements.player.value),
      incoming: Number(sub.elements.incoming.value) });
  });
  rallyOptions();
  subOptions();
}

function record(form, kind, details) {
  try {
    match.add(kind, details);
    persist();
    render();
    const selector = kind === "sub" ? "#sub button" : "#rally select[name='action']";
    (app.querySelector(selector) ?? app.querySelector("#undo")).focus();
  } catch (error) {
    handleRuleError(form, error);
  }
}

function handleRuleError(form, error) {
  if (!(error instanceof RuleError)) throw error;
  setNotice(form, error.message);
}

function table(columns, rows, caption) {
  return '<div class="table-scroll" tabindex="0"><table><caption>' + caption + '</caption><thead><tr>' +
    columns.map(column => '<th scope="col">' + safe(column) + '</th>').join("") + '</tr></thead><tbody>' +
    rows.map(row => '<tr>' + columns.map(column => '<td>' + safe(row[column]) + '</td>').join("") + '</tr>').join("") +
    "</tbody></table></div>";
}

function renderTab() {
  app.querySelectorAll("[data-tab]").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.tab === activeTab));
  });
  const panel = app.querySelector("#tab-content");
  if (activeTab === "stats") {
    panel.innerHTML = '<p class="hint">個人得分含扣球、攔網與發球直接得分。其他得分與失誤計入團隊比分。</p>' +
      table(["隊伍", "背號", "球員", "個人得分", "個人失誤", ...Volley.statsColumns.slice(3, -2)], match.stats(), "球員貢獻");
  } else if (activeTab === "export") {
    panel.innerHTML = `<p class="hint">逐球 CSV 含比分、發球權和雙方站位。跨裝置接續比賽時請使用 JSON 備份。</p>
      <div class="button-row">
        <button id="export-log" ${match.events.length ? "" : "disabled"}>下載逐球 CSV</button>
        <button id="export-stats">下載球員 CSV</button>
        <button id="export-backup">下載 JSON 備份</button>
      </div>`;
    panel.querySelector("#export-log").onclick = () => download("volley_play_by_play.csv", "text/csv",
      Volley.csv(Volley.logColumns, match.rows()));
    panel.querySelector("#export-stats").onclick = () => download("volley_player_stats.csv", "text/csv",
      Volley.csv(Volley.statsColumns, match.stats()));
    panel.querySelector("#export-backup").onclick = () => download("volley_match.json", "application/json", match.backup(true));
  } else {
    panel.innerHTML = match.events.length ?
      table(["序號", "局次", "事件", "事件隊伍", "球員", "上場球員", "A 隊分數", "B 隊分數", "輪轉隊伍"],
        match.rows().reverse(), "逐球紀錄") :
      '<p class="hint">記錄第一球後，逐球明細會出現在這裡。</p>';
  }
}

function download(filename, type, data) {
  const url = URL.createObjectURL(new Blob([data], { type: type + ";charset=utf-8" }));
  const link = document.createElement("a");
  link.download = filename;
  link.href = url;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function render() {
  updateStorageStatus();
  if (match) renderMatch();
  else renderSetup();
}

render();
