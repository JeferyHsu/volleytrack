/* Match rules shared by the GitHub Pages interface and its tests. */
"use strict";

const Volley = (() => {
  const actions = new Map([
    ["扣球得分", [true, true]], ["攔網得分", [true, true]], ["發球直接得分", [true, true]],
    ["發球失誤", [false, true]], ["攻擊失誤", [false, true]], ["接發失誤", [false, true]],
    ["其他得分", [true, false]], ["其他失誤", [false, false]],
  ]);
  const servingAction = action => ["發球直接得分", "發球失誤"].includes(action);
  const individualActions = [...actions].filter(([, [, individual]]) => individual).map(([action]) => action);
  const logColumns = ["序號", "時間（UTC）", "局次", "事件", "事件隊伍", "球員", "上場球員",
    "得分隊伍", "A 隊", "B 隊", "A 隊分數", "B 隊分數", "A 隊勝局", "B 隊勝局", "下一發球隊",
    "輪轉隊伍", "A 隊 P1–P6", "B 隊 P1–P6"];
  const statsColumns = ["隊伍", "背號", "球員", ...individualActions, "個人得分", "個人失誤"];
  const backupLimit = 2_000_000;

  class RuleError extends Error {}

  function assert(condition, message) {
    if (!condition) throw new RuleError(message);
  }

  function roster(text) {
    const players = text.split(/\r?\n/).filter(row => row.trim()).map(row => {
      const parts = /^\s*([0-9]{1,2})\s*,(.*)$/.exec(row);
      assert(parts, "每列請使用「背號,姓名」，例如 7,替補球員。");
      return [Number(parts[1]), parts[2].trim()];
    });
    validateRoster(players);
    return players;
  }

  function validateRoster(players) {
    assert(Array.isArray(players) && players.length >= 6 && players.length <= 14,
      "每隊請登錄 6 至 14 位球員。");
    assert(players.every(row => Array.isArray(row) && row.length === 2 &&
      Number.isInteger(row[0]) && row[0] >= 1 && row[0] <= 99 &&
      typeof row[1] === "string" && row[1].trim() && [...row[1].trim()].length <= 24),
    "背號請使用 1 至 99，姓名須為 1 至 24 字。");
    assert(new Set(players.map(([n]) => n)).size === players.length, "同一隊的球員背號不得重複。");
  }

  function validateLineups(rosters, lineups) {
    assert(Array.isArray(lineups) && lineups.length === 2, "請設定兩隊的先發。");
    lineups.forEach((lineup, team) => {
      const numbers = new Set(rosters[team].map(([n]) => n));
      assert(Array.isArray(lineup) && lineup.length === 6 && lineup.every(n => numbers.has(n))
        && new Set(lineup).size === 6, "每隊 P1 至 P6 必須是六位不同的登錄球員。");
    });
  }

  function validateConfig(config) {
    const { names, rosters, lineups, serve, best_of, practice_target } = config;
    assert(Array.isArray(names) && names.length === 2 && names.every(n =>
      typeof n === "string" && n.trim() && [...n.trim()].length <= 24), "兩隊隊名須為 1 至 24 字。");
    assert(names[0].trim() !== names[1].trim(), "兩隊需使用不同隊名。");
    assert(Array.isArray(rosters) && rosters.length === 2, "請設定兩隊名單。");
    rosters.forEach(validateRoster);
    validateLineups(rosters, lineups);
    assert([0, 1].includes(serve), "請選擇先發球隊伍。");
    assert([1, 3, 5].includes(best_of), "不支援的賽制。");
    assert(Number.isInteger(practice_target) && practice_target >= 3 && practice_target <= 25,
      "練習局目標分須為 3 至 25。");
  }

  function startSet(number, sets, serve, lineups) {
    return { number, score: [0, 0], sets, serve, lineups, starters: lineups,
      substitutionLog: [[], []], setWinner: null, matchWinner: null };
  }

  function rotate(lineup) {
    return [...lineup.slice(1), lineup[0]];
  }

  class Match {
    constructor(config) {
      validateConfig(config);
      const { names, rosters, lineups, serve, best_of, practice_target } = config;
      this.config = {
        names: names.map(name => name.trim()),
        rosters: rosters.map(players => players.map(([n, name]) => [n, name.trim()])),
        lineups: lineups.map(lineup => [...lineup]),
        serve, best_of, practice_target,
      };
      this.players = this.config.rosters.map(players => new Map(players));
      this.events = [];
      this.states = [startSet(1, [0, 0], serve, this.config.lineups)];
    }

    get state() {
      return this.states.at(-1);
    }

    target(state = this.state) {
      const { best_of, practice_target } = this.config;
      return best_of === 1 ? practice_target : (state.number === best_of ? 15 : 25);
    }

    label(team, number) {
      return "#" + number + " " + this.players[team].get(number);
    }

    add(kind, details) {
      this.apply({ kind, time: new Date().toISOString(), action: "", player: null,
        incoming: null, lineups: [], ...details });
    }

    undo() {
      if (!this.events.length) return;
      this.events.pop();
      this.states.pop();
    }

    apply(event) {
      const { kind, team, action, player, incoming, lineups, time } = event;
      assert(["rally", "sub", "next"].includes(kind) && [0, 1].includes(team), "備份或操作中的事件類型無效。");
      assert(typeof time === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(time)
        && Number.isFinite(Date.parse(time)), "事件時間格式錯誤。");
      assert(Array.isArray(lineups) && (kind === "next" || lineups.length === 0), "只有開局事件可以更新先發名單。");
      assert(kind === "rally" || action === "", "只有回合事件可以指定攻防分類。");
      assert(kind === "sub" || incoming === null, "只有替補事件可以指定上場球員。");
      assert(kind !== "next" || player === null, "開局事件不需指定球員。");
      assert(this.state.matchWinner === null, "比賽已結束，可先撤銷上一筆操作。");

      let next;
      if (kind === "next") {
        assert(this.state.setWinner !== null, "上一局尚未結束。");
        validateLineups(this.config.rosters, lineups);
        next = startSet(this.state.number + 1, this.state.sets, team, lineups.map(row => [...row]));
      } else {
        assert(this.state.setWinner === null, "本局已結束，請先開始下一局。");
        next = kind === "rally" ? this.rally(event) : this.substitute(event);
      }
      this.events.push({ kind, time, team, action, player, incoming,
        lineups: lineups.map(row => [...row]) });
      this.states.push(next);
    }

    rally({ team, action, player }) {
      const state = this.state;
      const lineup = state.lineups[team];
      assert(actions.has(action), "請選擇有效的回合結果。");
      const [earned, individual] = actions.get(action);
      assert(individual ? lineup.includes(player) : player === null,
        individual ? "請選擇當下場上的球員。" : "團隊事件不需指定球員。");
      assert(!servingAction(action) || (team === state.serve && player === lineup[0]), "發球事件只能記在目前的 P1 發球員。");
      assert(action !== "接發失誤" || team !== state.serve, "接發失誤只能記在接發球隊。");

      const winner = earned ? team : 1 - team;
      const score = [...state.score];
      const lineups = [...state.lineups];
      const sets = [...state.sets];
      score[winner] += 1;
      if (winner !== state.serve) lineups[winner] = rotate(lineups[winner]);
      const wonSet = score[winner] >= this.target() && score[winner] - score[1 - winner] >= 2;
      if (wonSet) sets[winner] += 1;
      const wonMatch = sets[winner] > Math.floor(this.config.best_of / 2);
      return { ...state, score, lineups, sets, serve: winner,
        setWinner: wonSet ? winner : null, matchWinner: wonMatch ? winner : null };
    }

    substitute({ team, player, incoming }) {
      const state = this.state;
      const lineup = state.lineups[team];
      const starters = state.starters[team];
      const log = state.substitutionLog[team];
      assert(lineup.includes(player), "下場球員必須在場上。");
      assert(this.players[team].has(incoming) && !lineup.includes(incoming), "上場球員須已登錄且目前未在場上。");
      assert(log.length < 6, "本局該隊已使用六次一般替補。");
      if (starters.includes(player)) {
        assert(!starters.includes(incoming) && !log.some(([out, sub]) => out === player || sub === incoming),
          "該先發或替補已用過本局的進場配對。");
      } else {
        assert(log.some(([out, sub]) => out === incoming && sub === player), "替補球員只能由與他配對的先發球員換回。");
      }
      const lineups = [...state.lineups];
      const substitutionLog = [...state.substitutionLog];
      lineups[team] = lineup.map(n => n === player ? incoming : n);
      substitutionLog[team] = [...log, [player, incoming]];
      return { ...state, lineups, substitutionLog };
    }

    backup(pretty = false) {
      return JSON.stringify({ version: 1, config: this.config, events: this.events }, null, pretty ? 2 : 0);
    }

    static restore(raw) {
      assert(typeof raw === "string" && new TextEncoder().encode(raw).byteLength <= backupLimit,
        "備份過大，請使用 2 MB 以下的檔案。");
      try {
        const data = JSON.parse(raw.replace(/^\uFEFF/, ""));
        assert(data.version === 1 && Array.isArray(data.events), "備份格式或版本不支援。");
        const match = new Match(data.config);
        for (const event of data.events) match.apply(event);
        return match;
      } catch (error) {
        if (error instanceof RuleError) throw error;
        throw new RuleError("無法讀取 JSON 備份，請使用 VolleyTrack 匯出的檔案。");
      }
    }

    rows() {
      const { names } = this.config;
      return this.events.map((event, index) => {
        const { kind, action, time, team, player, incoming } = event;
        const before = this.states[index];
        const after = this.states[index + 1];
        const rally = kind === "rally";
        const values = [index + 1, time, after.number,
          rally ? action : (kind === "sub" ? "一般替補" : "開始下一局"), names[team],
          player === null ? "" : this.label(team, player),
          incoming === null ? "" : this.label(team, incoming),
          rally ? names[after.serve] : "", ...names, ...after.score, ...after.sets, names[after.serve],
          rally && before.serve !== after.serve ? names[after.serve] : "",
          ...after.lineups.map(lineup => lineup.join(" / "))];
        return Object.fromEntries(logColumns.map((key, i) => [key, values[i]]));
      });
    }

    stats() {
      const totals = new Map();
      for (const event of this.events) {
        if (event.kind !== "rally" || event.player === null) continue;
        const key = [event.team, event.player, event.action].join("/");
        totals.set(key, (totals.get(key) ?? 0) + 1);
      }
      return this.config.rosters.flatMap((teamPlayers, team) => teamPlayers.map(([n, name]) => {
        const row = { "隊伍": this.config.names[team], "背號": n, "球員": name,
          "個人得分": 0, "個人失誤": 0 };
        for (const action of individualActions) {
          const count = totals.get([team, n, action].join("/")) ?? 0;
          row[action] = count;
          row[actions.get(action)[0] ? "個人得分" : "個人失誤"] += count;
        }
        return row;
      }));
    }
  }

  function csv(columns, rows) {
    const encode = value => {
      let cell = String(value ?? "");
      if (typeof value === "string" && (/^[\s]*[=+\-@]/.test(cell) || /^[\t\r\n]/.test(cell))) cell = "'" + cell;
      return '"' + cell.replaceAll('"', '""') + '"';
    };
    return "\uFEFF" + [columns, ...rows.map(row => columns.map(column => row[column]))]
      .map(row => row.map(encode).join(",")).join("\r\n") + "\r\n";
  }

  const demoNames = ["海風隊", "山嵐隊"];
  const demoRosters = [0, 1].map(team => Array.from({ length: 8 }, (_, i) => {
    const number = team * 10 + i + 1;
    return [number, demoNames[team].slice(0, 2) + " " + number + " 號"];
  }));
  const demo = () => new Match({ names: demoNames, rosters: demoRosters,
    lineups: demoRosters.map(players => players.slice(0, 6).map(([n]) => n)),
    serve: 1, best_of: 1, practice_target: 5 });

  return { Match, RuleError, roster, actions, servingAction, csv, demo, demoNames, demoRosters,
    logColumns, statsColumns, backupLimit };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Volley;
