/**
 * Api.js: the web app (SPEC section 8). doGet and doPost send every request to one
 * handler below and always answer {ok:true,...} or {ok:false, error:'a plain sentence'}.
 *
 * Writes run inside the script lock and leave a line in the Log tab. Staff handlers only
 * ever return what that person's own screens need: never an email address, never someone
 * else's hours. Every manager handler checks the code first, in route_.
 *
 * Words used throughout:
 * - a "row" is a line of the Schedule tab, and its ID is the Row.key from Scheduler.js.
 * - "published" means the week has been built (see isPublished_).
 */

/* ---------------------------------------------------------------- web app ---- */

function doGet(e) {
  return reply_(function () {
    return route_((e && e.parameter) || {}, false);
  });
}

function doPost(e) {
  return reply_(function () {
    return route_(parseBody_(e), true);
  });
}

function reply_(work) {
  var out;
  try {
    resetRequestCache_();
    out = Object.assign({ ok: true }, work());
  } catch (err) {
    out = errorReply_(err);
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function parseBody_(e) {
  var body = (e && e.postData && e.postData.contents) || '';
  if (!body) return {};
  var parsed;
  try {
    parsed = JSON.parse(body);
  } catch (err) {
    fail_("We couldn't read that request.");
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail_("We couldn't read that request.");
  return parsed;
}

function actionTable_() {
  return {
    names: { run: apiNames_ },
    boot: { run: apiBoot_ },
    availability: { run: apiAvailability_ },
    saveAvailability: { run: apiSaveAvailability_, write: true },
    timeOffAdd: { run: apiTimeOffAdd_, write: true, notify: true },
    timeOffRemove: { run: apiTimeOffRemove_, write: true, notify: true },
    taskToggle: { run: apiTaskToggle_, write: true },
    taskNote: { run: apiTaskNote_, write: true },
    taskClaim: { run: apiTaskClaim_, write: true },
    projectTake: { run: apiProjectTake_, write: true },
    projectBack: { run: apiProjectBack_, write: true },
    suppliesReport: { run: apiSuppliesReport_, write: true },
    tasksSeen: { run: apiTasksSeen_, write: true },
    clockIn: { run: apiClockIn_, write: true },
    clockOut: { run: apiClockOut_, write: true },
    clockFix: { run: apiClockFix_, write: true },
    hoursAdd: { run: apiHoursAdd_, write: true },
    extraAdd: { run: apiExtraAdd_, write: true },
    extraRemove: { run: apiExtraRemove_, write: true },

    mgrCheck: { run: apiMgrCheck_, manager: true },
    mgrOverview: { run: apiMgrOverview_, manager: true },
    mgrBoard: { run: apiMgrBoard_, manager: true },
    mgrHours: { run: apiMgrHours_, manager: true },
    mgrRecurring: { run: apiMgrRecurring_, manager: true },
    mgrProjects: { run: apiMgrProjects_, manager: true },
    mgrProjectAdd: { run: apiMgrProjectAdd_, manager: true, write: true },
    mgrProjectEdit: { run: apiMgrProjectEdit_, manager: true, write: true },
    mgrProjectOrder: { run: apiMgrProjectOrder_, manager: true, write: true },
    mgrProjectRemove: { run: apiMgrProjectRemove_, manager: true, write: true },
    mgrProjectReopen: { run: apiMgrProjectReopen_, manager: true, write: true },
    adminEnsureTabs: { run: apiAdminEnsureTabs_, manager: true, write: true },
    mgrSuppliesDone: { run: apiMgrSuppliesDone_, manager: true, write: true },
    mgrRecurringAdd: { run: apiMgrRecurringAdd_, manager: true, write: true },
    mgrRecurringEdit: { run: apiMgrRecurringEdit_, manager: true, write: true },
    mgrOneOffAdd: { run: apiMgrOneOffAdd_, manager: true, write: true, notify: true },
    mgrOneOffEdit: { run: apiMgrOneOffEdit_, manager: true, write: true, notify: true },
    mgrOneOffDelete: { run: apiMgrOneOffDelete_, manager: true, write: true },
    mgrAssign: { run: apiMgrAssign_, manager: true, write: true, notify: true },
    mgrTaskDone: { run: apiMgrTaskDone_, manager: true, write: true },
    mgrTaskRemove: { run: apiMgrTaskRemove_, manager: true, write: true },
    mgrRebuild: { run: apiMgrRebuild_, manager: true, write: true, notify: true },
    mgrHoldWeek: { run: apiMgrHoldWeek_, manager: true, write: true },
    mgrRunHeldWeek: { run: apiMgrRunHeldWeek_, manager: true, write: true },
    mgrRemind: { run: apiMgrRemind_, manager: true, write: true },
    mgrHoursAdd: { run: apiMgrHoursAdd_, manager: true, write: true },
    mgrHoursEdit: { run: apiMgrHoursEdit_, manager: true, write: true },
    mgrHoursDelete: { run: apiMgrHoursDelete_, manager: true, write: true },

    adminSetup: { run: adminSetup_, write: true }, // checks its own code, since the first run sets it
  };
}

function route_(req, isPost) {
  var action = text_(req.action);
  var table = actionTable_();
  if (!Object.prototype.hasOwnProperty.call(table, action)) fail_("We don't know how to do that.");
  var entry = table[action];
  if (entry.write && !isPost) fail_('That has to be sent as a POST.');
  if (entry.manager) checkManagerCode_(action, req.code);
  if (!entry.write) return entry.run(req);
  return withLock_(function () {
    var before = entry.notify ? aOneOffHolders_() : null;
    var result = entry.run(req);
    if (before && result && typeof result === 'object') result.emailed = emailNewAOneOffs_(before, text_(entry.manager ? req.by : req.name));
    return result;
  });
}

/* ------------------------------------------------- A one-offs: tell the person ---- */

function isTopOneOff_(row) {
  return !!row.oneOffId && /^A/.test(text_(row.priority).toUpperCase());
}

/**
 * Taken before a change that can hand out one-offs: where every open one-off row is, and which weeks are
 * already out. A week the change itself builds (Re-run matching before the Friday run) is left to the Friday emails.
 */
function aOneOffHolders_() {
  var rows = Object.create(null); // 'id|name' -> [{ date, top }]
  scheduleRows_().forEach(function (row) {
    if (!row.oneOffId || !row.name || row.status !== 'open') return;
    var key = row.oneOffId + '|' + row.name;
    (rows[key] = rows[key] || []).push({ date: row.date, top: isTopOneOff_(row) });
  });
  var out = Object.create(null);
  var monday = nowInfo_().monday;
  [0, 7, 14].forEach(function (days) {
    var weekOf = addDays_(monday, days);
    out[weekOf] = isPublished_(weekOf);
  });
  return { rows: rows, out: out };
}

/**
 * After a change that can hand out one-offs (adding or editing one, Assign or Move, Re-run matching, someone
 * going out of town or coming back): anyone who now has an A one-off they didn't have, has it on a new day, or
 * has one that just became A, in a week that was already out, gets one email saying which. Not the person who
 * made the change. The Friday emails already list everything else. Returns the names emailed.
 */
function emailNewAOneOffs_(before, self) {
  var today = nowInfo_().date;
  var byName = Object.create(null);
  var order = [];
  scheduleRows_().forEach(function (row) {
    if (!isTopOneOff_(row) || !row.name || row.status !== 'open' || row.date < today) return;
    if (!before.out[row.weekOf] || (self && row.name.toLowerCase() === self.toLowerCase())) return;
    var had = before.rows[row.oneOffId + '|' + row.name] || [];
    var same = had.filter(function (one) {
      return one.date === row.date;
    })[0];
    if (same && same.top) return; // nothing new for them
    var change = same ? { kind: 'raised' } : had.length ? { kind: 'moved', from: had[0].date } : { kind: 'added' };
    if (!byName[row.name]) {
      byName[row.name] = [];
      order.push(row.name);
    }
    byName[row.name].push(Object.assign({ row: row }, change));
  });
  var sent = [];
  order.forEach(function (name) {
    var person = personNamed_(name);
    if (!person) return;
    var went = bestEffort_('new task email to ' + name, function () {
      return mailNewTasks_(person, byName[name]);
    });
    if (!went) return;
    sent.push(name);
    var now = Now_();
    byName[name].forEach(function (change) {
      if (assignedNow_(change.row)) updateRow_(TABS_.SCHEDULE, change.row._row, { 'Told At': now });
    });
  });
  return sent;
}

function withLock_(work) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS_)) {
    var busy = new Error('The site is busy right now. Please try again in a moment.');
    busy.userFacing = true;
    busy.retry = true;
    throw busy;
  }
  try {
    resetRequestCache_(); // anything read while waiting for the lock could be out of date
    var result = work();
    SpreadsheetApp.flush();
    return result;
  } catch (err) {
    sendWritesOfFailedRequest_();
    throw err;
  } finally {
    lock.releaseLock();
  }
}

/** A failed request's writes still land when its run ends. Sending them now means the next request in line can't read the sheet without them. */
function sendWritesOfFailedRequest_() {
  if (!req_().wrote) return;
  try {
    SpreadsheetApp.flush();
  } catch (err) {
    console.error('Could not send the writes of a failed request: ' + ((err && err.message) || err));
  }
}

/** The code, with the wrong-try limit: 8 wrong in 15 minutes locks that action for everyone for 15 minutes. */
function checkManagerCode_(action, code) {
  var cache = CacheService.getScriptCache();
  var lockKey = 'mgr_lock_' + action;
  var triesKey = 'mgr_tries_' + action;
  var lockedMessage = 'Too many wrong tries. Please wait 15 minutes and try again.';
  if (cache.get(lockKey)) fail_(lockedMessage);

  var real = PropertiesService.getScriptProperties().getProperty(PROP_MANAGER_CODE_);
  if (!real) fail_("The manager code hasn't been set up yet.");
  if (text_(code).slice(0, MAX_CODE_) === real) return;

  var now = Now_().getTime();
  var saved = JSON.parse(cache.get(triesKey) || 'null');
  var tries = saved && saved.until > now ? saved : { count: 0, until: now + MANAGER_LOCK_SECONDS_ * 1000 };
  tries.count += 1;
  if (tries.count >= MANAGER_MAX_TRIES_) {
    cache.put(lockKey, '1', MANAGER_LOCK_SECONDS_);
    cache.remove(triesKey);
    fail_(lockedMessage);
  }
  cache.put(triesKey, JSON.stringify(tries), Math.max(1, Math.ceil((tries.until - now) / 1000)));
  fail_("That manager code isn't right.");
}

/* ------------------------------------------------------------- input checks ---- */

/** The name must be an active person in the Staff tab. Returns that person. */
function requireStaff_(value) {
  var name = cleanText_(value, MAX_NAME_);
  if (!name) fail_('Please pick your name first.');
  var person = personNamed_(name);
  if (!person || !person.active) fail_("We can't find that name on the staff list. Please pick your name again.");
  return person;
}

function requireRow_(id) {
  var wanted = text_(id);
  var row = scheduleRows_().filter(function (candidate) {
    return candidate.id === wanted;
  })[0];
  if (!row) fail_("We can't find that task. Please refresh and try again.");
  return row;
}

/** A row belongs to whoever has it. Sign-in is by name alone, so a manager's name carries no extra power here. */
function requireOwnRow_(person, row) {
  if (row.name !== person.name) fail_("That task isn't on your list. Please refresh and try again.");
}

function requireDate_(value, label) {
  var date = text_(value);
  if (!isDateString_(date)) fail_('Please pick a ' + label + '.');
  return date;
}

function requireMonday_(value) {
  var date = text_(value);
  if (!isDateString_(date)) fail_('Please pick a week.');
  if (dayKey_(date) !== 'Mon') fail_('A week has to start on a Monday.');
  return date;
}

/** Settings.first_week: the first Monday the site schedules. */
function firstWeek_() {
  return dateString_(settings_().first_week);
}

/** Nothing ever runs for a week before first_week, so anything put in one would wait forever. */
function requireFromFirstWeek_(weekOf) {
  var first = firstWeek_();
  if (first && weekOf < first) fail_('The site starts the week of ' + monthDay_(first) + '. Please pick that week or a later one.');
}

function requireTime_(value, label) {
  var match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text_(value));
  if (!match) fail_('Please pick a ' + label + ' time.');
  return pad2_(Number(match[1])) + ':' + match[2];
}

function requireMonth_(value) {
  var month = text_(value);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) fail_('Please pick a month.');
  return month;
}

function requireHoursWanted_(value) {
  if (value === '' || value === null || value === undefined) fail_('Please tell us how many hours you want this week.');
  var hours = Number(value);
  if (!isFinite(hours) || hours < 0 || hours > HOURS_WANTED_MAX_) fail_('Hours wanted has to be between 0 and ' + HOURS_WANTED_MAX_ + '.');
  return Math.round(hours * 100) / 100;
}

/** Known days and half-hour steps from 0 up to DAY_HOURS_MAX_ only, with zero days dropped. Anything else is an error, not a guess. */
function cleanDayHours_(raw) {
  var dayHours = {};
  if (raw === null || raw === undefined || raw === '') return dayHours;
  if (typeof raw !== 'object' || Array.isArray(raw)) fail_("We couldn't read those hours. Please try again.");
  Object.keys(raw).forEach(function (day) {
    if (DAY_KEYS_.indexOf(day) < 0) fail_("We couldn't read those days. Please try again.");
    var value = raw[day];
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) fail_("We couldn't read those hours. Please try again.");
    var hours = Number(value);
    if (!(hours >= 0 && hours <= DAY_HOURS_MAX_)) fail_('Hours in a day have to be between 0 and ' + DAY_HOURS_MAX_ + '.');
    if (hours * 2 !== Math.floor(hours * 2)) fail_('Hours in a day go in half-hour steps.');
    if (hours > 0) dayHours[day] = hours;
  });
  return dayHours;
}

/* ------------------------------------------------------------------ views ---- */

/** Task in SPEC section 8. A one-off too big for one person's day also says partial:true. Minutes are for matching and managers, so staff replies don't carry them. */
function taskView_(row) {
  var view = {
    id: row.id,
    title: row.title,
    details: row.details,
    priority: row.priority,
    top: row.priority.charAt(0).toUpperCase() === 'A',
    done: row.status === 'done',
    doneAt: row.status === 'done' ? timeLabel_(row.doneAt) : '',
    note: row.note,
    date: row.date,
    kind: row.projectId ? 'project' : row.oneOffId ? 'oneoff' : /^set\|/.test(row.id) ? 'set' : 'recurring',
    rolled: !!row.rolledFrom,
  };
  if (row.projectId) view.projectId = row.projectId;
  var given = assignedNow_(row);
  view.by = given ? row.assignedBy : ''; // the manager who put it on this person's list, if one did
  view.fresh = given && !row.seenAt && row.status === 'open'; // they haven't said they've seen it
  var item = row.oneOffId ? oneOffNamed_(row.oneOffId) : null;
  if (item && row.minutes < item.minutes) view.partial = true;
  return view;
}

/** Task+doneBy, plus the minutes and state a manager needs to read a row. */
function managerTaskView_(row) {
  return Object.assign(taskView_(row), { minutes: row.minutes, doneBy: row.doneBy, status: row.status, source: row.source });
}

/** Top priority first, then the rest in task order, so check marks never make a row jump. */
function sortRows_(rows) {
  var tasks = taskIndex_();
  var orderOf = function (row) {
    return tasks[row.taskId] ? tasks[row.taskId].order : Infinity;
  };
  return rows.slice().sort(function (a, b) {
    var byOrder = orderOf(a) === orderOf(b) ? 0 : orderOf(a) - orderOf(b);
    return schedPriorityScore(b.priority) - schedPriorityScore(a.priority) || byOrder || compareText_(a.title, b.title);
  });
}

/** HoursEntry in SPEC section 8. */
function entryView_(entry) {
  return {
    id: entry.id,
    date: entry.date,
    dayLabel: dayLabel_(entry.date),
    in: timeLabel_(entry.inAt),
    out: timeLabel_(entry.outAt),
    hours: entryHours_(entry),
    flag: entry.flag,
    note: entry.note,
  };
}

function newestFirst_(a, b) {
  return b.inAt.getTime() - a.inAt.getTime();
}

function hoursOf_(name) {
  return hoursRows_().filter(function (entry) {
    return entry.name === name;
  });
}

/**
 * Still on the clock at this moment: no Out, and clocked in that same day or under
 * OPEN_SHIFT_MAX_HOURS_ ago, so a shift can run past midnight. Anything older is a forgotten clock-out.
 */
function entryRunning_(entry, at) {
  if (entry.outAt) return false;
  if (entry.date === denver_(at, 'yyyy-MM-dd')) return true;
  var age = at.getTime() - entry.inAt.getTime();
  return age >= 0 && age < OPEN_SHIFT_MAX_HOURS_ * 3600000;
}

function currentEntry_(name, at) {
  return (
    hoursOf_(name)
      .filter(function (entry) {
        return entryRunning_(entry, at);
      })
      .sort(newestFirst_)[0] || null
  );
}

/** The current entry is the one on the clock. An older one with no Out is stale, and the page asks about it first. */
function clockView_(name, info) {
  var current = currentEntry_(name, info.now);
  return {
    status: current ? 'in' : 'out',
    entry: current ? entryView_(current) : null,
    stale: hoursOf_(name)
      .filter(function (entry) {
        return !entry.outAt && entry.date < info.date && !(current && entry.id === current.id);
      })
      .sort(newestFirst_)
      .map(entryView_),
  };
}

function weekView_(person, weekOf) {
  var rows = scheduleForWeek_(weekOf).filter(function (row) {
    return row.name === person.name;
  });
  return withHeld_(weekOf, {
    weekOf: weekOf,
    label: weekLabel_(weekOf),
    published: isPublished_(weekOf),
    days: weekDates_(weekOf).map(function (date) {
      return {
        date: date,
        label: dayLabel_(date),
        tasks: sortRows_(
          rows.filter(function (row) {
            return row.date === date;
          })
        ).map(taskView_),
        off: isAway_(person.name, date),
        closed: closedNote_(date),
      };
    }),
  });
}

/** Adds held:true to a view of a week on hold, and nothing otherwise. */
function withHeld_(weekOf, view) {
  if (isHeld_(weekOf)) view.held = true;
  return view;
}

function todayView_(person, info) {
  var rows = scheduleRows_();
  var mine = function (row) {
    return row.name === person.name;
  };
  var today = rows.filter(function (row) {
    return row.date === info.date;
  });
  var later = rows.filter(function (row) {
    return mine(row) && row.date > info.date && row.status !== 'missed';
  });
  var next = null;
  if (later.length) {
    var date = later
      .map(function (row) {
        return row.date;
      })
      .sort()[0];
    next = {
      date: date,
      label: dayLabel_(date),
      count: later.filter(function (row) {
        return row.date === date;
      }).length,
    };
  }
  return {
    date: info.date,
    closed: closedNote_(info.date),
    tasks: sortRows_(today.filter(mine)).map(taskView_),
    openTasks: sortRows_(
      today.filter(function (row) {
        return !row.name && row.status === 'open' && mayTake_(person, row);
      })
    ).map(taskView_),
    next: next,
    extras: extrasOf_(person.name, info.date),
  };
}

/** What a manager put on this person's list from today on that they haven't said they've seen, soonest first. */
function newlyAssigned_(person, info) {
  return sortRows_(
    scheduleRows_().filter(function (row) {
      return row.name === person.name && row.status === 'open' && row.date >= info.date && assignedNow_(row) && !row.seenAt;
    })
  )
    .sort(function (a, b) {
      return compareText_(a.date, b.date);
    })
    .map(function (row) {
      return { id: row.id, title: row.title, date: row.date, dayLabel: dayLabel_(row.date), by: row.assignedBy };
    });
}

/** The person says they've seen these, so they stop being marked New. */
function apiTasksSeen_(req) {
  var person = requireStaff_(req.name);
  var ids = parseList_(req.ids);
  var now = Now_();
  scheduleRows_().forEach(function (row) {
    if (ids.indexOf(row.id) < 0 || row.name !== person.name || !assignedNow_(row) || row.seenAt) return;
    updateRow_(TABS_.SCHEDULE, row._row, { 'Seen At': now });
  });
  return {};
}

/** What this person wrote in for this day, beyond their list. */
function extrasOf_(name, date) {
  return extraRows_()
    .filter(function (row) {
      return row.name === name && row.date === date;
    })
    .map(function (row) {
      return { id: row.id, text: row.text };
    });
}

function availabilityStatus_(row) {
  if (!row) return 'missing';
  return row.none ? 'none' : 'submitted';
}

function availabilityWeeks_(person, info) {
  var first = nextMonday_(info.date);
  var line = function (weekOf) {
    var row = availabilityRow_(person.name, weekOf);
    return withHeld_(weekOf, {
      weekOf: weekOf,
      label: weekLabel_(weekOf),
      deadline: deadlineLabel_(weekOf),
      past: pastDeadline_(weekOf, info),
      status: availabilityStatus_(row),
      late: row ? row.late : false,
      hoursWanted: row ? row.hoursWanted : null,
    });
  };
  var weeks = [];
  // Someone who never answered can still pick up what's left of the week already under way.
  if (person.type === 'Flexible' && (isHeld_(info.monday) || (isPublished_(info.monday) && !availabilityRow_(person.name, info.monday)))) weeks.push(line(info.monday));
  for (var i = 0; i < WEEKS_AHEAD_; i++) weeks.push(line(addDays_(first, i * 7)));
  return weeks;
}

function timeOffView_(person, info) {
  return timeOffRows_()
    .filter(function (off) {
      return off.name === person.name && off.status !== 'cancelled' && off.to >= info.date;
    })
    .sort(function (a, b) {
      return compareText_(a.from, b.from);
    })
    .map(function (off) {
      return { id: off.id, from: off.from, to: off.to, label: rangeLabel_(off.from, off.to), note: off.note };
    });
}

function hoursView_(person, info) {
  var lastMonth = prevMonth_(info.month);
  var inMonth = function (month) {
    return function (entry) {
      return monthOf_(entry.date) === month;
    };
  };
  var mine = hoursOf_(person.name);
  var thisOnes = mine.filter(inMonth(info.month));
  var lastOnes = mine.filter(inMonth(lastMonth));
  return {
    monthLabel: monthName_(info.month),
    monthTotal: totalHours_(thisOnes),
    lastMonthLabel: monthName_(lastMonth),
    lastMonthTotal: totalHours_(lastOnes),
    entries: thisOnes.concat(lastOnes).sort(newestFirst_).map(entryView_),
  };
}

/* ------------------------------------------------------------ staff: reading ---- */

function apiNames_() {
  return {
    people: activeStaff_().map(function (person) {
      return { name: person.name, type: person.type };
    }),
  };
}

function apiBoot_(req) {
  var person = requireStaff_(req.name);
  var info = nowInfo_();
  var offset = denver_(info.now, 'Z');
  return {
    now: {
      iso: denver_(info.now, "yyyy-MM-dd'T'HH:mm:ss") + offset.slice(0, 3) + ':' + offset.slice(3),
      date: info.date,
      day: info.day,
      label: longDayLabel_(info.date),
      hour: info.hour,
      minute: info.minute,
    },
    me: { name: person.name, type: person.type, setDays: person.setDays, manager: person.type === 'Manager' },
    today: todayView_(person, info),
    clock: clockView_(person.name, info),
    week: bootWeeks_(person, info),
    availability: { weeks: availabilityWeeks_(person, info) },
    timeOff: timeOffView_(person, info),
    hours: hoursView_(person, info),
    projects: projectsView_(person, info),
    assigned: newlyAssigned_(person, info),
  };
}

/** This week and next. Until the site's first week has come, firstWeek says when that is, so the page can start there. */
function bootWeeks_(person, info) {
  var weeks = { thisWeek: weekView_(person, info.monday), nextWeek: weekView_(person, addDays_(info.monday, 7)) };
  var first = firstWeek_();
  if (first && first > info.monday) weeks.firstWeek = first;
  return weeks;
}

function apiAvailability_(req) {
  var person = requireStaff_(req.name);
  var info = nowInfo_();
  var weekOf = requireMonday_(req.weekOf);
  var row = availabilityRow_(person.name, weekOf);
  return withHeld_(weekOf, {
    weekOf: weekOf,
    days: weekDates_(weekOf).map(function (date) {
      return {
        key: dayKey_(date),
        date: date,
        label: String(dateParts_(date)[2]),
        off: isAway_(person.name, date),
        closed: closedNote_(date),
      };
    }),
    dayHours: row ? row.dayHours : {},
    hoursWanted: row ? row.hoursWanted : null,
    none: row ? row.none : false,
    notes: row ? row.notes : '',
    submittedAt: row ? stampLabel_(row.submittedAt) : '',
    late: row ? row.late : false,
    deadline: deadlineLabel_(weekOf),
    past: pastDeadline_(weekOf, info),
    last: lastSubmission_(person.name, weekOf),
  });
}

/** The most recent earlier week with hours in it, for Copy Last Week. A "can't work" week has nothing to copy. */
function lastSubmission_(name, weekOf) {
  var earlier = availabilityRows_()
    .filter(function (row) {
      return row.name === name && row.weekOf < weekOf && !row.none;
    })
    .sort(function (a, b) {
      return compareText_(b.weekOf, a.weekOf);
    })[0];
  return earlier ? { weekOf: earlier.weekOf, dayHours: earlier.dayHours, hoursWanted: earlier.hoursWanted } : null;
}

/* ------------------------------------------------- matching against the sheet ---- */

/** A week counts as published once it has been built. */
function isPublished_(weekOf) {
  return !!PropertiesService.getScriptProperties().getProperty(PROP_BUILT_PREFIX_ + weekOf);
}

function builtAt_(weekOf) {
  return toDate_(PropertiesService.getScriptProperties().getProperty(PROP_BUILT_PREFIX_ + weekOf));
}

function markBuilt_(weekOf) {
  PropertiesService.getScriptProperties().setProperty(PROP_BUILT_PREFIX_ + weekOf, Now_().toISOString());
}

/**
 * A Schedule row in the shape Scheduler.js works with. A missed row keeps its place through its
 * key, but carries no name: nobody spent that time, so it mustn't use up anyone's hours.
 */
function rowForScheduler_(row) {
  return {
    key: row.id,
    taskId: row.taskId,
    oneOffId: row.oneOffId,
    title: row.title,
    details: row.details,
    priority: row.priority,
    minutes: row.minutes,
    date: row.date,
    day: row.day,
    name: row.status === 'missed' || row.status === 'removed' ? '' : row.name,
    source: row.source,
    partial: false,
  };
}

/** A row that schedFillOpen may place. `_row` and `rolledFrom` ride along, since it keeps extra fields. */
function openRow_(row, changes) {
  return Object.assign(rowForScheduler_(row), { name: '', _row: row._row, rolledFrom: row.rolledFrom }, changes || {});
}

/** The one place a Scheduler Row becomes cells. Week Of follows the date. */
function rowToCells_(row) {
  return {
    ID: row.key,
    'Week Of': mondayOf_(row.date),
    Date: row.date,
    Day: row.day,
    Name: row.name,
    'Task ID': row.taskId,
    'One-Off ID': row.oneOffId,
    Task: row.title,
    Details: row.details,
    Priority: row.priority,
    Minutes: row.minutes,
    Source: row.source,
    Status: 'open',
    'Done At': '',
    'Done By': '',
    Note: '',
    'Rolled From': row.rolledFrom || '',
  };
}

/** Writes back rows that came through schedFillOpen and still have their `_row`. */
function saveFilledRows_(rows) {
  rows.forEach(function (row) {
    var fields = { Name: row.name, Date: row.date, Day: row.day, 'Week Of': mondayOf_(row.date), Minutes: row.minutes, Source: row.source };
    if (row.rolledFrom) fields['Rolled From'] = row.rolledFrom;
    updateRow_(TABS_.SCHEDULE, row._row, fields);
  });
}

/** The scheduler's input for one week, from the sheet. Locked rows and open rows are added by the caller. */
function matchInput_(weekOf) {
  var info = nowInfo_();
  return {
    weekOf: weekOf,
    today: info.date,
    staff: staff_().map(function (person) {
      return { name: person.name, rank: person.rank, type: person.type, active: person.active, setDays: person.setDays, setTasks: person.setTasks };
    }),
    tasks: tasks_(),
    oneOffs: oneOffs_()
      .filter(function (item) {
        return item.status === 'open' && item.weekOf === weekOf;
      })
      .map(function (item) {
        return { id: item.id, title: item.title, details: item.details, priority: item.priority, minutes: item.minutes, day: item.day, who: item.who, status: item.status };
      }),
    availability: availabilityMap_(weekOf),
    timeOff: timeOffRows_()
      .filter(function (off) {
        return off.status !== 'cancelled';
      })
      .map(function (off) {
        return { name: off.name, from: off.from, to: off.to };
      }),
    closedDays: Object.keys(closedDays_()),
    locked: [],
  };
}

/**
 * Matches a week around the rows being kept and returns the new rows. Anyone who
 * submitted late sits out the main pass, then takes what's left: "Anyone who submits late
 * only gets the tasks left over."
 *
 * The scheduler only sees rows inside the week. A row a manager moved into another week
 * keeps its key, so anything it hands back under a key that's already in use is dropped,
 * and an ID can never be in the sheet twice.
 */
function matchWeek_(weekOf, keepRows, onlyTask) {
  var input = matchInput_(weekOf);
  if (onlyTask) {
    // Just this one task, around everything already there: nothing else is made or moves.
    input.tasks = [onlyTask];
    input.oneOffs = [];
  }
  var end = addDays_(weekOf, 6);
  // A task a manager deleted is still in its place, so nothing makes it again.
  var removed = scheduleRowsAll_().filter(function (row) {
    return row.status === 'removed' && row.date >= weekOf && row.date <= end;
  });
  input.locked = keepRows.concat(removed).map(rowForScheduler_);

  var usedElsewhere = Object.create(null);
  scheduleRowsAll_().forEach(function (row) {
    if (row.date < weekOf || row.date > end) usedElsewhere[row.id] = true;
  });
  var notUsedElsewhere = function (row) {
    return !usedElsewhere[row.key];
  };

  var late = availabilityRows_()
    .filter(function (row) {
      return row.weekOf === weekOf && row.late && !row.none && input.availability[row.name];
    })
    .map(function (row) {
      return row.name;
    });
  var onTime = {};
  Object.keys(input.availability).forEach(function (name) {
    if (late.indexOf(name) < 0) onTime[name] = input.availability[name];
  });

  var first = schedBuildWeek(Object.assign({}, input, { availability: onTime }));
  var rows = first.rows.filter(notUsedElsewhere);
  var unfilled = first.unfilled.filter(notUsedElsewhere);
  if (!late.length || !unfilled.length) return rows;

  var assigned = rows.filter(function (row) {
    return row.name;
  });
  var second = schedFillOpen(Object.assign({}, input, { locked: input.locked.concat(assigned), open: unfilled, pool: late }));
  second.rows.forEach(function (row) {
    if (row.name) row.source = 'late';
  });
  return assigned.concat(second.rows);
}

/** Builds a week that isn't published yet. Safe to repeat after a crash: what's already written is locked, so it isn't made twice. */
function runWeekBuild_(weekOf) {
  if (isPublished_(weekOf)) return;
  var rows = matchWeek_(weekOf, scheduleForWeek_(weekOf));
  appendRows_(TABS_.SCHEDULE, rows.map(rowToCells_));
  markBuilt_(weekOf);
  log_('system', 'schedule built', 'Week of ' + weekOf + ': ' + rows.length + ' rows');
}

/* --------------------------------------------------------- staff: availability ---- */

function apiSaveAvailability_(req) {
  var person = requireStaff_(req.name);
  if (person.type !== 'Flexible') fail_("You're on the schedule automatically, so there's nothing to fill out.");
  var info = nowInfo_();
  var weekOf = requireMonday_(req.weekOf);
  if (weekOf < info.monday) fail_('That week has already passed.');
  if (daysBetween_(info.monday, weekOf) > WEEKS_MAX_AHEAD_ * 7) fail_('That week is too far ahead.');

  var none = isTrue_(req.none);
  var dayHours = none ? {} : cleanDayHours_(req.dayHours);
  var hoursWanted = none ? 0 : requireHoursWanted_(req.hoursWanted);
  if (!none && !(hoursWanted > 0)) fail_('Please tell us how many hours you want this week.');
  if (!none && !Object.keys(dayHours).length) fail_("Please add hours for at least one day, or tap Can't work this week.");

  var past = pastDeadline_(weekOf, info);
  var existing = availabilityRow_(person.name, weekOf);
  // An answer that came in on time stays on time after the deadline, unless it now offers more.
  var late = past && (!existing || existing.late || offersMore_(existing, dayHours, hoursWanted));
  var changed = !existing || existing.none !== none || existing.hoursWanted !== hoursWanted || dayHoursToText_(existing.dayHours) !== dayHoursToText_(dayHours);
  var cells = {
    'Week Of': weekOf,
    Name: person.name,
    'Submitted At': info.now,
    Late: late,
    None: none,
    'Hours Wanted': hoursWanted,
    Slots: dayHoursToText_(dayHours),
    Readable: none ? "Can't work this week" : dayHoursReadable_(dayHours),
    Notes: cleanText_(req.notes, MAX_TEXT_),
  };
  if (existing) updateRow_(TABS_.AVAILABILITY, existing._row, cells);
  else appendRows_(TABS_.AVAILABILITY, [cells]);
  log_(person.name, late ? 'availability (late)' : 'availability', weekOf + ': ' + cells.Readable + ', ' + hoursWanted + ' hours');

  var picked = [];
  if ((past || isHeld_(weekOf)) && isPublished_(weekOf)) {
    var outcome = lateFill_(person, weekOf, info);
    picked = outcome.picked;
    var overage = changed ? availabilityOverage_(person, weekOf, info) : [];
    // A first late answer always gets a line. After that, only when something actually happened.
    var newlyLate = late && !(existing && existing.late);
    if (newlyLate || picked.length || outcome.dropped.length || overage.length) {
      bestEffort_('late availability alert', function () {
        return alertAllowed_(person.name) && mailManagerLate_(person, weekOf, picked, outcome.dropped, late, overage);
      });
    }
  }
  return { late: late, picked: picked };
}

/** Does this save offer more hours on a day than the last one, or ask for more hours? */
function offersMore_(existing, dayHours, hoursWanted) {
  if (hoursWanted > existing.hoursWanted) return true;
  return Object.keys(dayHours).some(function (day) {
    return dayHours[day] > (existing.dayHours[day] || 0);
  });
}

/** What this person has that no longer fits what they just offered. Nothing moves for this, the managers just get told. */
function availabilityOverage_(person, weekOf, info) {
  var entry = availabilityMap_(weekOf)[person.name];
  if (!entry || entry.none) return [];
  var rows = scheduleForWeek_(weekOf).filter(function (row) {
    return row.name === person.name && row.status !== 'missed';
  });
  var total = function (list) {
    return list.reduce(function (sum, row) {
      return sum + row.minutes;
    }, 0);
  };
  var lines = [];
  if (total(rows) > entry.hoursWanted * 60 + SCHED_HOURS_TOLERANCE_) lines.push('Has ' + hoursText_(total(rows)) + ' hours this week and now wants ' + entry.hoursWanted + '.');
  weekDates_(weekOf).forEach(function (date) {
    var offered = entry.dayHours[dayKey_(date)];
    var dayMinutes = total(
      rows.filter(function (row) {
        return row.date === date;
      })
    );
    if (date >= info.date && offered && dayMinutes > offered * 60) lines.push(dayLabel_(date) + ': has ' + hoursText_(dayMinutes) + ' hours of work and is free for ' + offered + '.');
  });
  return lines;
}

/**
 * A late save in a published week: their future rows on days they took away are released,
 * then they alone can pick up those rows and anything else uncovered. Nobody else's work moves.
 */
function lateFill_(person, weekOf, info) {
  var rows = scheduleForWeek_(weekOf);
  var dayHours = availabilityMap_(weekOf)[person.name].dayHours;
  var released = rows.filter(function (row) {
    var dayGone = !(dayHours[row.day] > 0);
    return row.name === person.name && row.status === 'open' && row.source !== 'manual' && row.date >= info.date && dayGone;
  });
  var uncovered = rows.filter(function (row) {
    return !row.name && row.status === 'open' && row.date >= info.date;
  });
  var open = released.concat(uncovered);
  if (!open.length) return { picked: [], dropped: [] };

  var openIds = Object.create(null);
  open.forEach(function (row) {
    openIds[row.id] = true;
  });
  var input = matchInput_(weekOf);
  input.pool = [person.name];
  input.open = open.map(function (row) {
    return openRow_(row);
  });
  input.locked = rows
    .filter(function (row) {
      return row.name && !openIds[row.id];
    })
    .map(rowForScheduler_);

  var result = schedFillOpen(input);
  result.rows.forEach(function (row) {
    if (row.name) row.source = 'late';
  });
  saveFilledRows_(result.rows);

  var title = function (row) {
    return row.title;
  };
  return {
    picked: result.rows
      .filter(function (row) {
        return row.name === person.name;
      })
      .map(title),
    dropped: result.rows
      .filter(function (row) {
        return !row.name && released.some(function (gone) {
          return gone.id === row.key;
        });
      })
      .map(title),
  };
}

/* ------------------------------------------------------------ staff: time off ---- */

function apiTimeOffAdd_(req) {
  var person = requireStaff_(req.name);
  var info = nowInfo_();
  var from = requireDate_(req.from, 'first date');
  var to = text_(req.to) ? requireDate_(req.to, 'last date') : from;
  if (to < from) fail_('The last date has to be on or after the first date.');
  if (to < info.date) fail_('Those dates have already passed.');
  if (daysBetween_(from, to) > 366) fail_('That is more than a year. Please check the dates.');
  var note = cleanText_(req.note, MAX_TEXT_);

  var id = newId_('TO-');
  appendRows_(TABS_.TIME_OFF, [{ ID: id, Name: person.name, From: from, To: to, Note: note, 'Added At': info.now, Status: 'active' }]);
  log_(person.name, 'out of town', rangeLabel_(from, to) + (note ? ': ' + note : ''));

  var affected = [];
  var firstDay = from > info.date ? from : info.date;
  for (var week = mondayOf_(firstDay); week <= to; week = addDays_(week, 7)) {
    if (isPublished_(week)) affected = affected.concat(coverWeek_(person, week, firstDay, to));
  }
  if (affected.length) {
    bestEffort_('out of town alert', function () {
      return alertAllowed_(person.name) && mailManagerOutOfTown_(person, from, to, affected);
    });
  }
  return { id: id, affected: affected };
}

/** Releases this person's not-done rows in the range and covers them with whoever fits. */
function coverWeek_(person, weekOf, from, to) {
  var rows = scheduleForWeek_(weekOf);
  var released = rows.filter(function (row) {
    return row.name === person.name && row.status === 'open' && row.date >= from && row.date <= to;
  });
  if (!released.length) return [];
  var ids = Object.create(null);
  released.forEach(function (row) {
    ids[row.id] = true;
  });
  var input = matchInput_(weekOf);
  input.open = released.map(function (row) {
    return openRow_(row, { source: 'cover' });
  });
  input.locked = rows
    .filter(function (row) {
      return row.name && !ids[row.id];
    })
    .map(rowForScheduler_);
  var result = schedFillOpen(input);
  saveFilledRows_(result.rows);
  return result.rows.map(function (row) {
    return { date: row.date, title: row.title, coveredBy: row.name };
  });
}

function apiTimeOffRemove_(req) {
  var person = requireStaff_(req.name);
  var id = text_(req.id);
  var entry = timeOffRows_().filter(function (off) {
    return off.id === id && off.name === person.name;
  })[0];
  if (!entry) fail_("We can't find those dates. Please refresh and try again.");
  if (entry.status === 'cancelled') return { restored: [] };
  updateRow_(TABS_.TIME_OFF, entry._row, { Status: 'cancelled' });
  log_(person.name, 'out of town removed', rangeLabel_(entry.from, entry.to));
  if (person.type === 'Set') return { restored: restoreSetRows_(person, entry) };
  var restored = person.type === 'Flexible' ? refillAfterTimeOff_(person, entry) : [];
  if (restored.length) {
    bestEffort_('back in town alert', function () {
      return alertAllowed_(person.name) && mailManagerBackInTown_(person, entry, restored);
    });
  }
  return { restored: restored };
}

/** A Flexible person back from out of town gets first go at what's still uncovered on those days. Nobody else's work moves. */
function refillAfterTimeOff_(person, entry) {
  var info = nowInfo_();
  var first = entry.from > info.date ? entry.from : info.date;
  var restored = [];
  for (var week = mondayOf_(first); week <= entry.to; week = addDays_(week, 7)) {
    if (!isPublished_(week) || !availabilityMap_(week)[person.name]) continue;
    var rows = scheduleForWeek_(week);
    var open = rows.filter(function (row) {
      return !row.name && row.status === 'open' && row.date >= first && row.date <= entry.to;
    });
    if (!open.length) continue;
    var input = matchInput_(week);
    input.pool = [person.name];
    input.open = open.map(function (row) {
      return openRow_(row, /^set\|/.test(row.id) ? {} : { source: 'auto' }); // their own work again, not cover
    });
    input.locked = rows
      .filter(function (row) {
        return row.name;
      })
      .map(rowForScheduler_);
    var mine = schedFillOpen(input).rows.filter(function (row) {
      return row.name === person.name;
    });
    saveFilledRows_(mine);
    restored = restored.concat(
      mine.map(function (row) {
        return { date: row.date, title: row.title };
      })
    );
  }
  return restored;
}

/** Set rows in the cancelled range go back to the set person, on the date in their key, unless they're done or another trip still covers that date. */
function restoreSetRows_(person, entry) {
  var info = nowInfo_();
  var restored = [];
  scheduleRows_().forEach(function (row) {
    var key = row.id.split('|');
    if (key[0] !== 'set' || key[3] !== person.name || row.status !== 'open') return;
    var date = key[2];
    if (date < entry.from || date > entry.to || date < info.date || isAway_(person.name, date)) return;
    updateRow_(TABS_.SCHEDULE, row._row, { Name: person.name, Date: date, Day: dayKey_(date), 'Week Of': mondayOf_(date), Source: 'set' });
    restored.push({ date: date, title: row.title });
  });
  return restored;
}

/* --------------------------------------------------------------- staff: tasks ---- */

function apiTaskToggle_(req) {
  var person = requireStaff_(req.name);
  var row = requireRow_(req.id);
  requireOwnRow_(person, row);
  var done = isTrue_(req.done);
  if (done === (row.status === 'done')) return { doneAt: done ? timeLabel_(row.doneAt) : '' }; // a repeat tap or a retry changes nothing
  var now = Now_();
  updateRow_(TABS_.SCHEDULE, row._row, done ? { Status: 'done', 'Done At': now, 'Done By': person.name } : { Status: 'open', 'Done At': '', 'Done By': '' });
  if (row.oneOffId) {
    var item = oneOffNamed_(row.oneOffId);
    if (item && item.status !== 'deleted') updateRow_(TABS_.ONE_OFFS, item._row, done ? { Status: 'done', 'Done By': person.name, 'Done At': now } : { Status: 'open', 'Done By': '', 'Done At': '' });
  }
  if (row.projectId) {
    var project = projectNamed_(row.projectId);
    if (project && project.status !== 'removed') updateRow_(TABS_.PROJECTS, project._row, done ? { Status: 'done', 'Done By': person.name, 'Done At': now } : { Status: 'open', 'Done By': '', 'Done At': '' });
  }
  log_(person.name, done ? 'task done' : 'task undone', row.title + ' (' + row.date + ')');
  return { doneAt: done ? timeLabel_(now) : '' };
}

function apiTaskNote_(req) {
  var person = requireStaff_(req.name);
  var row = requireRow_(req.id);
  requireOwnRow_(person, row);
  var note = cleanText_(req.note, MAX_TEXT_);
  updateRow_(TABS_.SCHEDULE, row._row, { Note: note });
  log_(person.name, 'task note', row.title + ': ' + note);
  return {};
}

/** A one-off limited to certain people stays theirs, even while it's uncovered. */
function mayTake_(person, row) {
  var item = row.oneOffId ? oneOffNamed_(row.oneOffId) : null;
  return !item || !item.who.length || item.who.indexOf(person.name) >= 0;
}

function apiTaskClaim_(req) {
  var person = requireStaff_(req.name);
  var row = requireRow_(req.id);
  if (row.name === person.name) return { task: taskView_(row) };
  if (row.name) fail_('Someone else already took that one.');
  if (!mayTake_(person, row)) fail_('That one is set aside for someone else.');
  if (row.date !== nowInfo_().date) fail_('You can only take a task on the day it is due.');
  if (row.status !== 'open') fail_('That task is already finished.');
  updateRow_(TABS_.SCHEDULE, row._row, { Name: person.name, Source: 'manual' });
  log_(person.name, 'task taken', row.title + ' (' + row.date + ')');
  return { task: taskView_(requireRow_(row.id)) };
}

/* --------------------------------------------------------------- staff: hours ---- */

/** A queued tap keeps its real time, if that time is believable: within 12 hours, and at most 5 minutes ahead. */
function honoredTime_(at) {
  var now = Now_();
  if (at === null || at === undefined || at === '') return now;
  var ms = Number(at);
  if (!isFinite(ms)) return now;
  var ahead = ms - now.getTime();
  if (ahead > AT_MAX_AHEAD_MS_ || ahead < -AT_MAX_PAST_MS_) return now;
  return new Date(ms);
}

/** The Hours cell holds a formula so a person can trace it. Code works hours out from In and Out and never reads it. */
function appendHoursRow_(cells) {
  var row = appendRows_(TABS_.HOURS, [cells]);
  var headers = headersOf_(TABS_.HOURS);
  var inCell = columnLetter_(headers.indexOf('In') + 1) + row;
  var outCell = columnLetter_(headers.indexOf('Out') + 1) + row;
  sheet_(TABS_.HOURS)
    .getRange(row, headers.indexOf('Hours') + 1)
    .setFormula('=IF(' + outCell + '="","",ROUND((' + outCell + '-' + inCell + ')*24,2))');
}

function requireEntry_(id) {
  var wanted = text_(id);
  var entry = hoursRows_().filter(function (candidate) {
    return candidate.id === wanted;
  })[0];
  if (!entry) fail_("We can't find that entry. Please refresh and try again.");
  return entry;
}

function apiClockIn_(req) {
  var person = requireStaff_(req.name);
  var at = honoredTime_(req.at);
  if (!currentEntry_(person.name, at)) {
    appendHoursRow_({ ID: newId_('H-'), Date: wallToDate_(denver_(at, 'yyyy-MM-dd'), '00:00'), Name: person.name, In: at, Out: '', Source: 'clock', Flag: '', Note: '' });
    log_(person.name, 'clock in', stampLabel_(at));
  }
  return { clock: clockView_(person.name, nowInfo_()) };
}

/**
 * Closes the entry they're on the clock with, which can be from before midnight. An older
 * one is left for clockFix, so a repeated tap can't close yesterday's forgotten entry with
 * hours nobody worked. With nothing to close it answers as if it had, so a retry can't get stuck.
 */
function apiClockOut_(req) {
  var person = requireStaff_(req.name);
  var at = honoredTime_(req.at);
  var open = currentEntry_(person.name, at);
  if (open) {
    var fields = { Out: at.getTime() < open.inAt.getTime() ? open.inAt : at };
    if (open.flag === 'missing') fields.Flag = '';
    updateRow_(TABS_.HOURS, open._row, fields);
    log_(person.name, 'clock out', stampLabel_(at));
  }
  return { clock: clockView_(person.name, nowInfo_()) };
}

/**
 * When a shift ends, given its date and end time. An end at or before the start means the
 * next morning, if that makes a believable shift. If not, it stays on the date and checkShift_
 * turns it down, so a typo gets a sentence instead of 23 hours.
 */
function shiftEnd_(date, inAt, time, info) {
  var sameDay = wallToDate_(date, time);
  if (sameDay.getTime() > inAt.getTime()) return sameDay;
  var nextDay = wallToDate_(addDays_(date, 1), time);
  var believable = nextDay.getTime() - inAt.getTime() < SHIFT_MAX_HOURS_ * 3600000 && nextDay.getTime() <= info.now.getTime() + AT_MAX_AHEAD_MS_;
  return believable ? nextDay : sameDay;
}

/** Rejects a shift that can't be right: backwards, 16 hours or more, not happened yet, or on top of another entry. */
function checkShift_(name, inAt, outAt, exceptId, info) {
  if (outAt.getTime() <= inAt.getTime()) fail_('The end time has to be after the start time.');
  if (outAt.getTime() - inAt.getTime() >= SHIFT_MAX_HOURS_ * 3600000) fail_('That is 16 hours or more. Please check the times.');
  if (outAt.getTime() > info.now.getTime() + AT_MAX_AHEAD_MS_) fail_("That time hasn't happened yet.");
  hoursOf_(name).forEach(function (entry) {
    if (entry.id === exceptId) return;
    // An open entry runs until now if it's still on the clock. An older one has no known end, so it only blocks its start.
    var end = entry.outAt || (entryRunning_(entry, info.now) ? info.now : entry.inAt);
    if (inAt.getTime() < end.getTime() && entry.inAt.getTime() < outAt.getTime()) {
      fail_('That overlaps with another entry on ' + dayLabel_(entry.date) + ' (' + timeLabel_(entry.inAt) + (entry.outAt ? ' - ' + timeLabel_(entry.outAt) : '') + ').');
    }
  });
}

function apiClockFix_(req) {
  var person = requireStaff_(req.name);
  var entry = requireEntry_(req.id);
  if (entry.name !== person.name) fail_("That entry isn't yours. Please refresh and try again.");
  var info = nowInfo_();
  var time = requireTime_(req.out, 'finish');
  var outAt = shiftEnd_(entry.date, entry.inAt, time, info);
  if (entry.outAt) {
    if (entry.outAt.getTime() === outAt.getTime()) return { clock: clockView_(person.name, info), entry: entryView_(entry) }; // a retry
    fail_('That entry already has a clock-out. Please ask a manager to change it.');
  }
  if (outAt.getTime() <= entry.inAt.getTime()) fail_('That time is before you clocked in.');
  checkShift_(person.name, entry.inAt, outAt, entry.id, info);
  updateRow_(TABS_.HOURS, entry._row, { Out: outAt, Flag: 'fixed' });
  log_(person.name, 'clock fix', dayLabel_(entry.date) + ', finished ' + clockLabel_(time));
  return { clock: clockView_(person.name, info), entry: entryView_(requireEntry_(entry.id)) };
}

function apiHoursAdd_(req) {
  var person = requireStaff_(req.name);
  var info = nowInfo_();
  var date = requireDate_(req.date, 'date');
  if (date > info.date) fail_('That date is in the future.');
  if (daysBetween_(date, info.date) > HOURS_ADD_MAX_AGE_DAYS_) fail_('That date is too long ago. Please ask a manager to add it.');
  var inAt = wallToDate_(date, requireTime_(req.start, 'start'));
  var outAt = shiftEnd_(date, inAt, requireTime_(req.end, 'end'), info);
  checkShift_(person.name, inAt, outAt, null, info);
  var id = newId_('H-');
  appendHoursRow_({ ID: id, Date: wallToDate_(date, '00:00'), Name: person.name, In: inAt, Out: outAt, Source: 'manual', Flag: 'manual', Note: cleanText_(req.note, MAX_TEXT_) });
  log_(person.name, 'hours added', dayLabel_(date) + ', ' + timeLabel_(inAt) + ' - ' + timeLabel_(outAt));
  return { entry: entryView_(requireEntry_(id)) };
}

/* ---------------------------------------------------------- staff: extra work ---- */

/** Something they did today that wasn't on their list. Saying the same thing twice saves once, so a retry can't double it. */
function apiExtraAdd_(req) {
  var person = requireStaff_(req.name);
  var info = nowInfo_();
  var text = cleanText_(req.text, MAX_TEXT_);
  if (!text) fail_('Please say what you did.');
  var already = extraRows_().some(function (row) {
    return row.name === person.name && row.date === info.date && row.text === text;
  });
  if (!already) {
    appendRows_(TABS_.EXTRA, [{ ID: newId_('X-'), Date: info.date, Name: person.name, Work: text, 'Added At': info.now }]);
    log_(person.name, 'extra work', text);
  }
  return { extras: extrasOf_(person.name, info.date) };
}

function apiExtraRemove_(req) {
  var person = requireStaff_(req.name);
  var wanted = text_(req.id);
  var row = extraRows_().filter(function (candidate) {
    return candidate.id === wanted && candidate.name === person.name;
  })[0];
  if (row) {
    deleteRows_(TABS_.EXTRA, [row._row]);
    log_(person.name, 'extra work removed', row.text);
  }
  return { extras: extrasOf_(person.name, nowInfo_().date) };
}

/* ---------------------------------------------------------------- managers ---- */

function apiMgrCheck_() {
  return {};
}

/** Who a manager action is credited to: their name if it's a real one, else just "Manager". */
function managerName_(by) {
  var person = personNamed_(cleanText_(by, MAX_NAME_));
  return person ? person.name : 'Manager';
}

/** The next Monday's deadline, and which Flexible people haven't answered. */
function missingAvailability_(weekOf) {
  return activeStaff_().filter(function (person) {
    return person.type === 'Flexible' && !availabilityRow_(person.name, weekOf);
  });
}

/** Weeks a manager can flip through. Nothing before first_week, since nothing runs for those. */
function boardWeeks_(info) {
  var first = firstWeek_();
  var weeks = Object.create(null);
  weeks[info.monday] = true;
  weeks[addDays_(info.monday, 7)] = true;
  if (first > info.monday) weeks[first] = true;
  scheduleRows_().forEach(function (row) {
    weeks[mondayOf_(row.date)] = true;
  });
  var withExtras = Object.create(null);
  extraRows_().forEach(function (row) {
    weeks[mondayOf_(row.date)] = true;
    withExtras[mondayOf_(row.date)] = true;
  });
  return Object.keys(weeks)
    .filter(function (weekOf) {
      return weekOf >= first || withExtras[weekOf];
    })
    .sort()
    .slice(-10)
    .map(function (weekOf) {
      return { weekOf: weekOf, label: weekLabel_(weekOf) };
    });
}

function boardDay_(date, weekRows) {
  var dayRows = sortRows_(
    weekRows.filter(function (row) {
      return row.date === date;
    })
  );
  var names = [];
  staff_().forEach(function (person) {
    if (dayRows.some(function (row) {
      return row.name === person.name;
    })) names.push(person.name);
  });
  // Someone taken off the Staff tab can still have rows, and those rows still need showing.
  dayRows.forEach(function (row) {
    if (row.name && names.indexOf(row.name) < 0) names.push(row.name);
  });
  return {
    date: date,
    label: dayLabel_(date),
    closed: closedNote_(date),
    groups: names.map(function (name) {
      return {
        name: name,
        tasks: dayRows
          .filter(function (row) {
            return row.name === name;
          })
          .map(managerTaskView_),
      };
    }),
    uncovered: dayRows
      .filter(function (row) {
        return !row.name;
      })
      .map(managerTaskView_),
    extras: extraRows_()
      .filter(function (row) {
        return row.date === date;
      })
      .map(function (row) {
        return { name: row.name, text: row.text, at: timeLabel_(row.addedAt) };
      }),
  };
}

function boardPerson_(person, weekOf, weekRows) {
  var rows = weekRows.filter(function (row) {
    return row.name === person.name;
  });
  var availability = availabilityRow_(person.name, weekOf);
  var flexible = person.type === 'Flexible';
  var end = addDays_(weekOf, 6);
  return {
    name: person.name,
    rank: person.rank,
    type: person.type,
    wanted: flexible && availability ? availability.hoursWanted : null,
    assignedMin: rows.reduce(function (sum, row) {
      return row.status === 'missed' ? sum : sum + row.minutes;
    }, 0),
    doneCount: rows.filter(function (row) {
      return row.status === 'done';
    }).length,
    taskCount: rows.length,
    loggedHours: totalHours_(
      hoursOf_(person.name).filter(function (entry) {
        return entry.date >= weekOf && entry.date <= end;
      })
    ),
    avail: flexible ? availabilityStatus_(availability) : 'set',
    submittedAt: availability ? stampLabel_(availability.submittedAt) : '',
    late: availability ? availability.late : false,
    notes: availability ? availability.notes : '',
    off: weekDates_(weekOf)
      .filter(function (date) {
        return isAway_(person.name, date);
      })
      .map(dayLabel_),
  };
}

function oneOffNamed_(id) {
  return (
    oneOffs_().filter(function (item) {
      return item.id === id;
    })[0] || null
  );
}

function requireOneOff_(id) {
  var item = oneOffNamed_(text_(id));
  if (!item) fail_("We can't find that one-off. Please refresh and try again.");
  return item;
}

/** The row that carries a one-off. */
function rowOfOneOff_(id) {
  return (
    scheduleRows_().filter(function (row) {
      return row.oneOffId === id;
    })[0] || null
  );
}

function oneOffView_(item) {
  var row = rowOfOneOff_(item.id);
  return {
    id: item.id,
    title: item.title,
    details: item.details,
    priority: item.priority,
    minutes: item.minutes,
    weekOf: item.weekOf,
    weekLabel: item.weekOf ? weekLabel_(item.weekOf) : '',
    day: item.day,
    who: item.who,
    status: item.status,
    addedBy: item.addedBy,
    added: stampLabel_(item.added),
    assignedTo: row ? row.name : '',
    assignedDate: row ? row.date : '',
    assignedLabel: row ? dayLabel_(row.date) : '',
    assignedMinutes: row ? row.minutes : 0,
    doneBy: item.doneBy,
    doneAt: stampLabel_(item.doneAt),
  };
}

function apiMgrBoard_(req) {
  var info = nowInfo_();
  var weekOf = text_(req.weekOf) ? requireMonday_(req.weekOf) : info.monday;
  var weekRows = scheduleForWeek_(weekOf);
  var coming = heldWeek_() || nextMonday_(info.date); // while a week is on hold, it's the one still being waited on
  var people = staff_().filter(function (person) {
    if (person.type === 'Manager') {
      return weekRows.some(function (row) {
        return row.name === person.name;
      });
    }
    return person.active;
  });
  return withHeld_(weekOf, {
    weekOf: weekOf,
    label: weekLabel_(weekOf),
    published: isPublished_(weekOf),
    builtAt: stampLabel_(builtAt_(weekOf)),
    weeks: boardWeeks_(info),
    onClock: hoursRows_()
      .filter(function (entry) {
        return entryRunning_(entry, info.now);
      })
      .map(function (entry) {
        return { name: entry.name, since: timeLabel_(entry.inAt) };
      }),
    days: weekDates_(weekOf).map(function (date) {
      return boardDay_(date, weekRows);
    }),
    people: people.map(function (person) {
      return boardPerson_(person, weekOf, weekRows);
    }),
    nextWeek: {
      weekOf: coming,
      deadline: deadlineLabel_(coming),
      missing: missingAvailability_(coming).map(function (person) {
        return person.name;
      }),
    },
    oneOffs: oneOffs_()
      .filter(function (item) {
        return item.weekOf === weekOf && item.status !== 'deleted';
      })
      .map(oneOffView_),
    staffNames: activeStaff_().map(function (person) {
      return person.name;
    }),
    workDays: workDaysMap_(weekOf),
  });
}

/**
 * The dates in a week someone can be given work by hand (Assign or Move): Flexible people on the days they
 * said they're available, Set people on their set days, managers any day. Never a closed day or a day
 * they're out of town.
 */
function workDates_(person, weekOf) {
  var closed = closedDays_();
  var away = function (date) {
    return timeOffRows_().some(function (off) {
      return off.name === person.name && off.status !== 'cancelled' && off.from <= date && date <= (off.to || off.from);
    });
  };
  var chose;
  if (person.type === 'Flexible') {
    var entry = availabilityMap_(weekOf)[person.name];
    chose = function (date) {
      return !!entry && !entry.none && Number(entry.hoursWanted) > 0 && Number((entry.dayHours || {})[dayKey_(date)]) > 0;
    };
  } else if (person.type === 'Set') {
    chose = function (date) {
      return (person.setDays || []).indexOf(dayKey_(date)) >= 0;
    };
  } else {
    chose = function () {
      return true;
    };
  }
  return weekDates_(weekOf).filter(function (date) {
    return !closed[date] && chose(date) && !away(date);
  });
}

function workDaysMap_(weekOf) {
  var map = {};
  activeStaff_().forEach(function (person) {
    map[person.name] = workDates_(person, weekOf);
  });
  return map;
}

/* ------------------------------------------------------------ managers: overview ---- */

/** 'Set', 'Mon-Sat', or the days listed. */
function taskDaysText_(task) {
  var every = task.every > 1 ? ', every ' + task.every + ' weeks' : '';
  if (task.setOnly) return 'Set' + every;
  if (task.days.join() === DAY_KEYS_.slice(0, 6).join()) return 'Mon-Sat' + every;
  if (task.days.length === 7) return 'Every day' + every;
  return task.days.join(', ') + every;
}

/** Where a one-off stands: done, open (someone has it), uncovered, missed, or waiting for its week to go out. */
function oneOffState_(item, row) {
  if (item.status === 'done' || (row && row.status === 'done')) return 'done';
  if (!row) return 'waiting';
  if (row.status === 'missed') return 'missed';
  return row.name ? 'open' : 'uncovered';
}

/** One screen for the managers: this week's tasks, hours this week and last, and every regular task. Always the current Monday to Sunday. */
function apiMgrOverview_() {
  var info = nowInfo_();
  var weekOf = info.monday;
  var end = addDays_(weekOf, 6);
  var lastWeekOf = addDays_(weekOf, -7);
  var weekRows = scheduleForWeek_(weekOf);
  var isDone = function (row) {
    return row.status === 'done';
  };

  var counts = { done: 0, open: 0, missed: 0, uncovered: 0 };
  weekRows.forEach(function (row) {
    if (row.status === 'done') counts.done += 1;
    else if (row.status === 'missed') counts.missed += 1;
    else if (row.name) counts.open += 1;
    else counts.uncovered += 1;
  });

  // Hours go by the entry's date, the same as Manage > Hours and payroll. An open entry adds nothing until it closes.
  var all = hoursRows_();
  var between = function (from, to) {
    return function (entry) {
      return entry.date >= from && entry.date <= to;
    };
  };
  var thisOnes = all.filter(between(weekOf, end));
  var lastOnes = all.filter(between(lastWeekOf, addDays_(weekOf, -1)));
  var either = thisOnes.concat(lastOnes);
  var names = staff_()
    .filter(function (person) {
      return (person.active && person.type !== 'Manager') || either.some(function (entry) {
        return entry.name === person.name;
      });
    })
    .map(function (person) {
      return person.name;
    });
  either.forEach(function (entry) {
    if (names.indexOf(entry.name) < 0) names.push(entry.name);
  });
  var onClock = all
    .filter(function (entry) {
      return entryRunning_(entry, info.now);
    })
    .map(function (entry) {
      return entry.name;
    });

  var first = firstWeek_();
  var view = {
    weekOf: weekOf,
    label: weekLabel_(weekOf),
    published: isPublished_(weekOf),
    counts: counts,
    days: weekDates_(weekOf).map(function (date) {
      var rows = weekRows.filter(function (row) {
        return row.date === date;
      });
      return { date: date, label: dayLabel_(date), done: rows.filter(isDone).length, total: rows.length, closed: closedNote_(date) };
    }),
    hours: {
      lastLabel: weekLabel_(lastWeekOf),
      thisWeek: totalHours_(thisOnes),
      lastWeek: totalHours_(lastOnes),
      people: names.map(function (name) {
        var theirs = function (entry) {
          return entry.name === name;
        };
        return { name: name, thisWeek: totalHours_(thisOnes.filter(theirs)), lastWeek: totalHours_(lastOnes.filter(theirs)), onClock: onClock.indexOf(name) >= 0 };
      }),
    },
    tasks: tasks_().map(function (task) {
      var rows = weekRows.filter(function (row) {
        return row.taskId === task.id && !row.oneOffId;
      });
      return {
        id: task.id,
        title: task.title,
        cadence: task.cadence,
        priority: task.priority,
        days: taskDaysText_(task),
        minutes: task.minutes,
        active: task.active,
        thisWeek: schedTaskInWeek(task, weekOf),
        done: rows.filter(isDone).length,
        scheduled: rows.length,
      };
    }),
    oneOffs: oneOffs_()
      .filter(function (item) {
        return item.weekOf === weekOf && item.status !== 'deleted';
      })
      .map(function (item) {
        var row = rowOfOneOff_(item.id);
        return { id: item.id, title: item.title, who: row ? row.name : '', dayLabel: row ? dayLabel_(row.date) : '', status: oneOffState_(item, row) };
      }),
    supplies: openSupplies_(),
    staffNames: activeStaff_().map(function (person) {
      return person.name;
    }),
  };
  if (first && first > weekOf) view.firstWeekLabel = monthDay_(first);
  return withHeld_(weekOf, view);
}

/* ------------------------------------------------------------ managers: one-offs ---- */

/** Validates what a one-off can hold. For an edit, `source` is the old values with the new ones laid over them. */
function cleanOneOff_(source) {
  var title = cleanText_(source.title, MAX_TITLE_);
  if (!title) fail_('Please say what needs done.');
  var priority = text_(source.priority || 'B').toUpperCase();
  if (!/^[ABC]\+*$/.test(priority)) fail_('Priority has to be A, B or C.');
  var minutes = Number(source.minutes === undefined || source.minutes === '' ? 30 : source.minutes);
  if (!(minutes >= 1 && minutes <= ONE_OFF_MAX_MINUTES_)) fail_('About how long has to be between 1 minute and 16 hours.');
  var day = '';
  if (text_(source.day)) {
    var days = isDateString_(text_(source.day)) ? [dayKey_(text_(source.day))] : parseDays_(source.day);
    if (days.length !== 1) fail_('Please pick one day, or any day.');
    day = days[0];
  }
  return {
    title: title,
    details: cleanText_(source.details, MAX_TEXT_),
    priority: priority,
    minutes: Math.round(minutes),
    weekOf: requireMonday_(source.weekOf),
    day: day,
    who: parseList_(source.who).map(function (name) {
      return requireStaff_(name).name;
    }),
  };
}

/**
 * Puts a one-off on the schedule with schedFillOpen, moving its row if it already has one.
 * In an unpublished week it just waits for the build, so any row it had comes off.
 * Returns {name, date}, or null when it's waiting.
 */
function placeOneOff_(id) {
  var item = requireOneOff_(id);
  var row = rowOfOneOff_(id);
  var hadRow = row && row.status === 'open';
  if (!isPublished_(item.weekOf)) {
    if (hadRow) deleteRows_(TABS_.SCHEDULE, [row._row]);
    return null;
  }
  var input = matchInput_(item.weekOf);
  input.locked = scheduleForWeek_(item.weekOf)
    .filter(function (other) {
      return other.name && other.oneOffId !== id;
    })
    .map(rowForScheduler_);
  var fresh = { key: 'oneoff|' + id, taskId: '', oneOffId: id, title: item.title, details: item.details, priority: item.priority, minutes: item.minutes, date: '', day: '', name: '', source: 'auto', partial: false };
  input.open = [hadRow ? Object.assign(fresh, { _row: row._row, rolledFrom: row.rolledFrom }) : fresh];
  var placed = schedFillOpen(input).rows[0];
  if (hadRow) saveFilledRows_([placed]);
  else appendRows_(TABS_.SCHEDULE, [rowToCells_(placed)]);
  return { name: placed.name, date: placed.date };
}

function apiMgrOneOffAdd_(req) {
  var fields = cleanOneOff_(req);
  var info = nowInfo_();
  if (fields.weekOf < info.monday) fail_('That week is already over.');
  requireFromFirstWeek_(fields.weekOf);
  var by = managerName_(req.by);
  var id = newId_('O-');
  appendRows_(TABS_.ONE_OFFS, [
    {
      ID: id,
      Added: info.now,
      'Added By': by,
      Task: fields.title,
      Details: fields.details,
      Priority: fields.priority,
      Minutes: fields.minutes,
      'Week Of': fields.weekOf,
      Day: fields.day,
      Who: fields.who.join(', '),
      Status: 'open',
      'Done By': '',
      'Done At': '',
    },
  ]);
  var placed = placeOneOff_(id);
  if (fields.who.length && placed && placed.name) markAssigned_('oneoff|' + id, by, null);
  log_(by, 'one-off added', fields.title + ' (week of ' + fields.weekOf + ')');
  return { id: id, placed: placed, oneOff: oneOffView_(requireOneOff_(id)) };
}

function apiMgrOneOffEdit_(req) {
  var item = requireOneOff_(req.id);
  if (item.status === 'deleted') fail_('That one-off has been deleted.');
  var merged = { title: item.title, details: item.details, priority: item.priority, minutes: item.minutes, weekOf: item.weekOf, day: item.day, who: item.who };
  Object.keys(merged).forEach(function (field) {
    if (req[field] !== undefined) merged[field] = req[field];
  });
  var fields = cleanOneOff_(merged);
  if (fields.weekOf !== item.weekOf && fields.weekOf < nowInfo_().monday) fail_('That week is already over.');
  requireFromFirstWeek_(fields.weekOf);

  var moved = fields.weekOf !== item.weekOf || fields.day !== item.day || fields.who.join() !== item.who.join();
  var resized = fields.minutes !== item.minutes;
  updateRow_(TABS_.ONE_OFFS, item._row, {
    Task: fields.title,
    Details: fields.details,
    Priority: fields.priority,
    Minutes: fields.minutes,
    'Week Of': fields.weekOf,
    Day: fields.day,
    Who: fields.who.join(', '),
  });

  var row = rowOfOneOff_(item.id);
  var had = row ? { name: row.name, date: row.date } : null;
  var hasOpenRow = row && row.status === 'open';
  if (hasOpenRow) {
    var cells = { Task: fields.title, Details: fields.details, Priority: fields.priority };
    if (resized) cells.Minutes = fields.minutes; // a partial row only holds what fit, so a new title can't change its size
    updateRow_(TABS_.SCHEDULE, row._row, cells);
  }
  // A new size has to fit all over again, unless a manager put it there by hand.
  var replace = moved || !row || (resized && hasOpenRow && row.source !== 'manual');
  var placed = item.status === 'open' && replace ? placeOneOff_(item.id) : null;
  if (fields.who.length && placed && placed.name) markAssigned_('oneoff|' + item.id, managerName_(req.by), had);
  log_(managerName_(req.by), 'one-off edited', fields.title);
  return { placed: placed, oneOff: oneOffView_(requireOneOff_(item.id)) };
}

function apiMgrOneOffDelete_(req) {
  var item = requireOneOff_(req.id);
  updateRow_(TABS_.ONE_OFFS, item._row, { Status: 'deleted' });
  var open = scheduleRows_().filter(function (row) {
    return row.oneOffId === item.id && row.status !== 'done';
  });
  deleteRows_(
    TABS_.SCHEDULE,
    open.map(function (row) {
      return row._row;
    })
  );
  log_(managerName_(req.by), 'one-off deleted', item.title);
  return {};
}

/* ---------------------------------------------------------- managers: the week ---- */

/* ------------------------------------------------------------------ supplies ---- */

/** What's still out or running low, newest first, for the managers. */
function openSupplies_() {
  return supplies_()
    .filter(function (item) {
      return item.status === 'open';
    })
    .map(function (item) {
      return { id: item.id, name: item.name, kinds: item.kinds, text: item.text, at: stampLabel_(item.addedAt) };
    });
}

/** The question at clock-out: anything out or running low? The same words from the same person that day only count once. */
function apiSuppliesReport_(req) {
  var person = requireStaff_(req.name);
  var text = cleanText_(req.text, MAX_TEXT_);
  if (!text) fail_("Please say what's out or running low.");
  var kinds = parseList_(req.kinds).filter(function (kind) {
    return SUPPLY_KINDS_.indexOf(kind) >= 0;
  });
  if (!tabReady_(TABS_.SUPPLIES)) fail_("The sheet isn't set up for supplies yet. Please tell a manager instead.");
  var info = nowInfo_();
  var already = supplies_().some(function (item) {
    return item.name === person.name && item.text === text && item.addedAt && dateString_(item.addedAt) === info.date;
  });
  if (!already) {
    appendRows_(TABS_.SUPPLIES, [{ ID: newId_('S-'), 'Added At': info.now, Name: person.name, Category: kinds.join(', '), What: text, Status: 'open', 'Done By': '', 'Done At': '' }]);
    log_(person.name, 'supplies low', (kinds.length ? kinds.join(', ') + ': ' : '') + text);
    bestEffort_('supplies email', function () {
      return alertAllowed_(person.name) && mailSuppliesLow_(person, kinds, text, info.now);
    });
  }
  return {};
}

/** A manager has it in hand: it comes off the Overview. */
function apiMgrSuppliesDone_(req) {
  var item = supplies_().filter(function (one) {
    return one.id === text_(req.id);
  })[0];
  if (!item) fail_("We can't find that one. It may have been cleared already.");
  if (item.status === 'open') {
    var by = managerName_(req.by);
    updateRow_(TABS_.SUPPLIES, item._row, { Status: 'done', 'Done By': by, 'Done At': nowInfo_().now });
    log_(by, 'supplies handled', item.text);
  }
  return { supplies: openSupplies_() };
}

/* ------------------------------------------------------------------ projects ---- */

function projectNamed_(id) {
  return projects_().filter(function (item) {
    return item.id === text_(id);
  })[0];
}

function requireProject_(id) {
  var item = projectNamed_(id);
  if (!item || item.status === 'removed') fail_("We can't find that project. It may have been taken off the list.");
  return item;
}

function mayTakeProject_(person, item) {
  return !item.who.length || item.who.indexOf(person.name) >= 0;
}

/** Who has each project today (a row not done yet), and the last day someone worked on it without finishing. */
function projectDays_(info) {
  var today = Object.create(null);
  var last = Object.create(null);
  scheduleRowsAll_().forEach(function (row) {
    if (!row.projectId) return;
    if (row.date === info.date && row.status === 'open') today[row.projectId] = row;
    if (row.status === 'returned' && (!last[row.projectId] || row.date > last[row.projectId].date)) last[row.projectId] = row;
  });
  return { today: today, last: last };
}

function lastWorkedView_(row) {
  return row ? { name: row.name, label: dayLabel_(row.date) } : null;
}

/** The Projects tab for one person: the open projects they may take, top priority first. */
function projectsView_(person, info) {
  var days = projectDays_(info);
  return projects_()
    .filter(function (item) {
      return item.status === 'open' && mayTakeProject_(person, item);
    })
    .map(function (item) {
      var row = days.today[item.id];
      return {
        id: item.id,
        title: item.title,
        details: item.details,
        forYou: item.who.length > 0,
        takenBy: row ? row.name : '',
        mine: !!row && row.name === person.name,
        lastWorked: lastWorkedView_(days.last[item.id]),
      };
    });
}

/** 'project|P-1a2b3c|2026-12-01|David', with a count on the end if that one is already used today. */
function projectRowId_(id, date, name) {
  var base = 'project|' + id + '|' + date + '|' + name;
  var used = Object.create(null);
  scheduleRowsAll_().forEach(function (row) {
    used[row.id] = true;
  });
  if (!used[base]) return base;
  for (var n = 2; ; n++) if (!used[base + '|' + n]) return base + '|' + n;
}

/** A staff member takes a project: it goes on their list for today. Taking one you already have changes nothing. */
function apiProjectTake_(req) {
  var person = requireStaff_(req.name);
  var item = requireProject_(req.id);
  var info = nowInfo_();
  if (item.status === 'done') fail_('That project is already done.');
  if (!mayTakeProject_(person, item)) fail_('That project is set aside for someone else.');
  var row = projectDays_(info).today[item.id];
  if (row && row.name !== person.name) fail_(row.name + ' already has that one today.');
  if (!row) {
    ensureColumns_(TABS_.SCHEDULE, ['Project ID']);
    appendRows_(TABS_.SCHEDULE, [
      {
        ID: projectRowId_(item.id, info.date, person.name),
        'Week Of': info.monday,
        Date: info.date,
        Day: dayKey_(info.date),
        Name: person.name,
        'Task ID': '',
        'One-Off ID': '',
        Task: item.title,
        Details: item.details,
        Priority: '',
        Minutes: 0,
        Source: 'project',
        Status: 'open',
        'Done At': '',
        'Done By': '',
        Note: '',
        'Rolled From': '',
        'Project ID': item.id,
      },
    ]);
    log_(person.name, 'project taken', item.title);
  }
  return { today: todayView_(person, info), projects: projectsView_(person, info) };
}

/** Gives back a project taken today and not checked off, so anyone can take it. */
function apiProjectBack_(req) {
  var person = requireStaff_(req.name);
  var info = nowInfo_();
  var id = text_(req.id);
  var rows = scheduleRows_().filter(function (row) {
    return row.projectId === id && row.name === person.name && row.date === info.date;
  });
  var open = rows.filter(function (row) {
    return row.status === 'open';
  });
  if (!open.length && rows.some(function (row) {
    return row.status === 'done';
  })) fail_('You already checked that one off. Uncheck it on Today first.');
  if (open.length) {
    deleteRows_(
      TABS_.SCHEDULE,
      open.map(function (row) {
        return row._row;
      })
    );
    log_(person.name, 'project put back', open[0].title);
  }
  return { today: todayView_(person, info), projects: projectsView_(person, info) };
}

/** Every project for the managers: open ones in order, then the most recent done ones. */
function apiMgrProjects_() {
  var info = nowInfo_();
  var days = projectDays_(info);
  var all = projects_();
  var view = function (item) {
    var row = days.today[item.id];
    return {
      id: item.id,
      title: item.title,
      details: item.details,
      who: item.who,
      status: item.status,
      takenBy: row ? row.name : '',
      lastWorked: lastWorkedView_(days.last[item.id]),
      doneBy: item.status === 'done' ? item.doneBy : '',
      doneAt: item.status === 'done' ? stampLabel_(item.doneAt) : '',
    };
  };
  return {
    open: all
      .filter(function (item) {
        return item.status === 'open';
      })
      .map(view),
    done: all
      .filter(function (item) {
        return item.status === 'done';
      })
      .sort(function (a, b) {
        return (b.doneAt ? b.doneAt.getTime() : 0) - (a.doneAt ? a.doneAt.getTime() : 0);
      })
      .slice(0, 30)
      .map(view),
    staffNames: activeStaff_().map(function (person) {
      return person.name;
    }),
  };
}

function cleanProject_(source) {
  var title = cleanText_(source.title, MAX_TITLE_);
  if (!title) fail_('Please say what the project is.');
  return {
    title: title,
    details: cleanText_(source.details, MAX_TEXT_),
    who: parseList_(source.who).map(function (name) {
      return requireStaff_(name).name;
    }),
  };
}

function nextProjectOrder_() {
  return (
    projects_().reduce(function (top, item) {
      return Math.max(top, item.order);
    }, 0) + 1
  );
}

/** A new project goes at the bottom, the lowest priority, until a manager moves it up. */
function apiMgrProjectAdd_(req) {
  var fields = cleanProject_(req);
  var by = managerName_(req.by);
  var id = newId_('P-');
  appendRows_(TABS_.PROJECTS, [
    {
      ID: id,
      Order: nextProjectOrder_(),
      Project: fields.title,
      Details: fields.details,
      Who: fields.who.join(', '),
      Status: 'open',
      Added: nowInfo_().now,
      'Added By': by,
      'Done By': '',
      'Done At': '',
    },
  ]);
  log_(by, 'project added', fields.title);
  return Object.assign({ id: id }, apiMgrProjects_());
}

function apiMgrProjectEdit_(req) {
  var item = requireProject_(req.id);
  var merged = { title: item.title, details: item.details, who: item.who };
  ['title', 'details', 'who'].forEach(function (field) {
    if (req[field] !== undefined) merged[field] = req[field];
  });
  var fields = cleanProject_(merged);
  updateRow_(TABS_.PROJECTS, item._row, { Project: fields.title, Details: fields.details, Who: fields.who.join(', ') });
  scheduleRows_().forEach(function (row) {
    if (row.projectId === item.id && row.status === 'open') updateRow_(TABS_.SCHEDULE, row._row, { Task: fields.title, Details: fields.details });
  });
  log_(managerName_(req.by), 'project edited', fields.title);
  return apiMgrProjects_();
}

/** The open projects in the order given, top priority first. Any the page didn't list keep their order after those. */
function apiMgrProjectOrder_(req) {
  var open = projects_().filter(function (item) {
    return item.status === 'open';
  });
  var byId = Object.create(null);
  open.forEach(function (item) {
    byId[item.id] = item;
  });
  var ordered = [];
  parseList_(req.ids).forEach(function (id) {
    var item = byId[id];
    if (item && ordered.indexOf(item) < 0) ordered.push(item);
  });
  open.forEach(function (item) {
    if (ordered.indexOf(item) < 0) ordered.push(item);
  });
  var changed = 0;
  ordered.forEach(function (item, index) {
    if (item.order === index + 1) return;
    updateRow_(TABS_.PROJECTS, item._row, { Order: index + 1 });
    changed++;
  });
  if (changed) {
    log_(
      managerName_(req.by),
      'projects reordered',
      ordered
        .slice(0, 3)
        .map(function (item, index) {
          return index + 1 + '. ' + item.title;
        })
        .join('; ')
    );
  }
  return apiMgrProjects_();
}

/** Takes a project off the list. Anyone who has it today loses it from their list too. */
function apiMgrProjectRemove_(req) {
  var item = requireProject_(req.id);
  updateRow_(TABS_.PROJECTS, item._row, { Status: 'removed' });
  var open = scheduleRows_().filter(function (row) {
    return row.projectId === item.id && row.status === 'open';
  });
  deleteRows_(
    TABS_.SCHEDULE,
    open.map(function (row) {
      return row._row;
    })
  );
  log_(managerName_(req.by), 'project removed', item.title);
  return apiMgrProjects_();
}

/** A done project goes back on the list, at the bottom. The day it was checked off stays done. */
function apiMgrProjectReopen_(req) {
  var item = requireProject_(req.id);
  if (item.status === 'done') {
    updateRow_(TABS_.PROJECTS, item._row, { Status: 'open', 'Done By': '', 'Done At': '', Order: nextProjectOrder_() });
    log_(managerName_(req.by), 'project reopened', item.title);
  }
  return apiMgrProjects_();
}

/** Adds any tab or column this version of the site needs and the sheet doesn't have yet. Nothing existing changes. */
function apiAdminEnsureTabs_() {
  var book = book_();
  var added = [];
  Object.keys(HEADERS_).forEach(function (tab) {
    if (book.getSheetByName(tab)) return;
    ensureTab_(book, tab);
    added.push(tab);
  });
  markLateTabsReady_();
  // Start this run's reads over, so the batch asks for the new tab and sees the headers just written.
  SpreadsheetApp.flush();
  resetRequestCache_();
  req_().noBatch = false;
  Object.keys(HEADERS_).forEach(function (tab) {
    if (added.indexOf(tab) >= 0) return;
    var missing = HEADERS_[tab].filter(function (header) {
      return headersOf_(tab).indexOf(header) < 0;
    });
    if (!missing.length) return;
    ensureColumns_(tab, missing);
    added.push(tab + ': ' + missing.join(', '));
  });
  // Settings added after the first setup. An older sheet sends supply emails to whoever replies already go to.
  var keys = readTab_(TABS_.SETTINGS).map(function (row) {
    return text_(row['Key']);
  });
  var late = [['supplies_email', text_(settings_().reply_to), SUPPLIES_EMAIL_NOTE_]].filter(function (item) {
    return keys.indexOf(item[0]) < 0;
  });
  if (late.length) {
    appendRows_(
      TABS_.SETTINGS,
      late.map(function (item) {
        return { Key: item[0], Value: item[1], Notes: item[2] };
      })
    );
    added.push(
      'Settings: ' +
        late
          .map(function (item) {
            return item[0];
          })
          .join(', ')
    );
  }
  if (added.length) log_('setup', 'tabs added', added.join('; '));
  return { added: added };
}

/* ----------------------------------------------------------- repeating tasks ---- */

/** The first week, from this one on, that a task runs in, or '' if it doesn't within a year. */
function nextRunWeek_(task, monday) {
  for (var i = 0; i < 53; i++) {
    var weekOf = addDays_(monday, i * 7);
    if (schedTaskInWeek(task, weekOf)) return weekOf;
  }
  return '';
}

/** A task on Manage > Tasks. */
function recurringView_(task, info) {
  var next = task.active && !task.setOnly ? nextRunWeek_(task, info.monday) : '';
  return {
    id: task.id,
    title: task.title,
    details: task.details,
    priority: task.priority,
    minutes: task.minutes,
    days: task.days,
    daysText: taskDaysText_(task),
    every: task.every,
    canMove: task.flexDays > 0,
    active: task.active,
    setOnly: task.setOnly,
    next: next,
    nextLabel: next ? weekLabel_(next) : '',
  };
}

function apiMgrRecurring_() {
  var info = nowInfo_();
  var weeks = [];
  for (var i = 0; i < 8; i++) {
    var weekOf = addDays_(info.monday, i * 7);
    weeks.push({ weekOf: weekOf, label: weekLabel_(weekOf), out: isPublished_(weekOf) });
  }
  return {
    tasks: tasks_().map(function (task) {
      return recurringView_(task, info);
    }),
    weeks: weeks,
  };
}

/** Checks a repeating task from Manage. `starts` is the Monday of its first week, or '' to leave it as it was. */
function cleanRecurring_(source) {
  var title = cleanText_(source.title, MAX_TITLE_);
  if (!title) fail_('Please say what needs done.');
  var priority = text_(source.priority || 'B').toUpperCase();
  if (!/^[ABC]\+*$/.test(priority)) fail_('Priority has to be A, B or C.');
  var minutes = Number(source.minutes === undefined || source.minutes === '' ? 30 : source.minutes);
  if (!(minutes >= 1 && minutes <= ONE_OFF_MAX_MINUTES_)) fail_('About how long has to be between 1 minute and 16 hours.');
  var days = parseDays_(Array.isArray(source.days) ? source.days.join(', ') : source.days);
  if (!days.length) fail_('Please pick at least one day.');
  var every = Number(source.every === undefined || source.every === '' ? 1 : source.every);
  if (!(every >= 1 && every <= TASK_EVERY_MAX_ && Math.floor(every) === every)) fail_('Please pick every week or every 2 weeks.');
  return {
    title: title,
    details: cleanText_(source.details, MAX_TEXT_),
    priority: priority,
    minutes: Math.round(minutes),
    days: days,
    every: every,
    starts: text_(source.starts) ? requireMonday_(source.starts) : '',
    canMove: source.canMove === undefined ? true : isTrue_(source.canMove),
  };
}

/** 'Daily', '1x per week', '2x every 2 weeks': the same words the Tasks tab already uses. */
function cadenceText_(days, every) {
  if (every === 1 && days.join() === DAY_KEYS_.slice(0, 6).join()) return 'Daily';
  return days.length + 'x ' + (every === 1 ? 'per week' : 'every ' + every + ' weeks');
}

/** How far a task from Manage can move when nobody's in on its day: anywhere in its week if it's once a week, a day either side at 2 or 3 times, and not at all past that. */
function flexFor_(fields) {
  if (!fields.canMove || fields.days.length > 3) return 0;
  return fields.days.length === 1 ? TASK_MOVE_FLEX_ : TASK_MOVE_FLEX_MULTI_;
}

/** T16, T17...: one past the highest T number on the Tasks tab or anywhere on the Schedule, so an old ID is never used again. */
function nextTaskId_() {
  var top = 0;
  var see = function (id) {
    var match = /^T(\d+)$/i.exec(text_(id));
    if (match) top = Math.max(top, Number(match[1]));
  };
  tasks_().forEach(function (task) {
    see(task.id);
  });
  scheduleRowsAll_().forEach(function (row) {
    see(row.taskId);
  });
  var next = top + 1;
  return 'T' + (next < 10 ? '0' + next : String(next));
}

function requireTask_(id) {
  var task = taskIndex_()[text_(id)];
  if (!task) fail_("We can't find that task. It may have been taken off the Tasks tab.");
  return task;
}

/**
 * Puts one repeating task on the weeks that are already out, from today on, matched around everyone's
 * work so nothing else moves. Weeks still to be built pick it up on Friday. Returns the new rows.
 */
function placeRecurring_(id, info) {
  var task = taskIndex_()[id];
  if (!task || !task.active || task.setOnly) return [];
  var added = [];
  [info.monday, addDays_(info.monday, 7)].forEach(function (weekOf) {
    if (!isPublished_(weekOf) || !schedTaskInWeek(task, weekOf)) return;
    var rows = matchWeek_(weekOf, scheduleForWeek_(weekOf), task).filter(function (row) {
      return row.taskId === task.id && !row.oneOffId && row.date >= info.date;
    });
    if (!rows.length) return;
    appendRows_(TABS_.SCHEDULE, rows.map(rowToCells_));
    added = added.concat(rows);
  });
  return added;
}

function apiMgrRecurringAdd_(req) {
  var fields = cleanRecurring_(req);
  var info = nowInfo_();
  if (!fields.starts) fields.starts = info.monday;
  if (fields.starts < info.monday) fail_('Please pick this week or a later one to start.');
  requireFromFirstWeek_(fields.starts);
  var by = managerName_(req.by);
  var id = nextTaskId_();
  ensureColumns_(TABS_.TASKS, ['Every', 'Starts']);
  appendRows_(TABS_.TASKS, [
    {
      ID: id,
      Task: fields.title,
      Details: fields.details,
      'How Frequent': cadenceText_(fields.days, fields.every),
      Priority: fields.priority,
      Minutes: fields.minutes,
      Days: fields.days.join(', '),
      'Flex Days': flexFor_(fields),
      Active: true,
      Every: fields.every,
      Starts: fields.starts,
    },
  ]);
  var placed = placeRecurring_(id, info);
  log_(by, 'task added', fields.title + ' (' + fields.days.join(', ') + ', ' + (fields.every === 1 ? 'every week' : 'every ' + fields.every + ' weeks') + ', from the week of ' + fields.starts + ')');
  return { id: id, placed: placed.length, task: recurringView_(requireTask_(id), info) };
}

/**
 * Changes a task from Manage. New words, priority or length also go on anything not done yet from today on.
 * New days, how often, its start or whether it can move: anything not done from tomorrow on (and anything
 * uncovered today) comes off and is matched again, unless a manager put it there by hand or it was carried
 * over, so today's lists stay as they are. Stopping it takes everything not done off from today, apart from
 * anything a manager put there by hand.
 */
function apiMgrRecurringEdit_(req) {
  var task = requireTask_(req.id);
  if (task.setOnly) fail_('That one belongs to set staff, so change it on the Tasks tab of the sheet.');
  var info = nowInfo_();
  var by = managerName_(req.by);
  var merged = { title: task.title, details: task.details, priority: task.priority, minutes: task.minutes, days: task.days, every: task.every, starts: '', canMove: task.flexDays > 0 };
  ['title', 'details', 'priority', 'minutes', 'days', 'every', 'starts', 'canMove'].forEach(function (field) {
    if (req[field] !== undefined) merged[field] = req[field];
  });
  var fields = cleanRecurring_(merged);
  var starts = fields.starts || task.starts;
  // The same weeks as before, named by a later one of them, keeps the start it had.
  if (fields.every === task.every && task.starts && starts > task.starts && schedTaskInWeek(task, starts)) starts = task.starts;
  if (fields.every > 1 && !starts) starts = info.monday;
  if (starts !== task.starts && starts < info.monday) fail_('Please pick this week or a later one to start.');
  var active = req.active === undefined ? task.active : isTrue_(req.active);
  var daysChanged = fields.days.join() !== task.days.join();
  var flex = daysChanged || fields.canMove !== task.flexDays > 0 ? flexFor_(fields) : task.flexDays;

  var cells = { Task: fields.title, Details: fields.details, Priority: fields.priority, Minutes: fields.minutes, 'Flex Days': flex, Active: active };
  if (daysChanged || fields.every !== task.every) {
    cells.Days = fields.days.join(', ');
    cells['How Frequent'] = cadenceText_(fields.days, fields.every);
  }
  if (fields.every !== task.every || starts !== task.starts) {
    ensureColumns_(TABS_.TASKS, ['Every', 'Starts']);
    cells.Every = fields.every;
    cells.Starts = starts;
  }
  updateRow_(TABS_.TASKS, task._row, cells);

  var textChanged = fields.title !== task.title || fields.details !== task.details || fields.priority !== task.priority || fields.minutes !== task.minutes;
  var planChanged = daysChanged || fields.every !== task.every || starts !== task.starts || flex !== task.flexDays || active !== task.active;
  var out = [info.monday, addDays_(info.monday, 7)].filter(isPublished_);
  var notDone = scheduleRows_().filter(function (row) {
    return row.taskId === task.id && !row.oneOffId && row.status === 'open' && row.date >= info.date && out.indexOf(mondayOf_(row.date)) >= 0;
  });
  if (textChanged) {
    notDone.forEach(function (row) {
      updateRow_(TABS_.SCHEDULE, row._row, { Task: fields.title, Details: fields.details, Priority: fields.priority, Minutes: fields.minutes });
    });
  }
  var removed = [];
  var placed = [];
  if (planChanged) {
    var stopping = !active && task.active;
    removed = notDone.filter(function (row) {
      if (row.source === 'manual') return false;
      return stopping || (row.source !== 'carry' && (row.date > info.date || !row.name));
    });
    deleteRows_(
      TABS_.SCHEDULE,
      removed.map(function (row) {
        return row._row;
      })
    );
    if (active) placed = placeRecurring_(task.id, info);
  }
  var what = active === task.active ? 'task edited' : active ? 'task started again' : 'task stopped';
  log_(by, what, fields.title + (removed.length || placed.length ? ' (' + removed.length + ' off the schedule, ' + placed.length + ' on)' : ''));
  return { placed: placed.length, removed: removed.length, task: recurringView_(requireTask_(task.id), info) };
}

function apiMgrAssign_(req) {
  var row = requireRow_(req.id);
  if (row.status === 'done') fail_('That task is already done.');
  var person = requireStaff_(req.name);
  var info = nowInfo_();
  var date = text_(req.date) ? requireDate_(req.date, 'day') : row.date;
  if (date < info.date) fail_('Please pick today or a later day.');
  if (closedNote_(date)) fail_('The gym is closed that day.');
  if (workDates_(person, mondayOf_(date)).indexOf(date) < 0) {
    var away = timeOffRows_().some(function (off) {
      return off.name === person.name && off.status !== 'cancelled' && off.from <= date && date <= (off.to || off.from);
    });
    fail_(firstName_(person.name) + (away ? ' is out of town on ' + DAY_NAMES_[dayKey_(date)] + '.' : " isn't available on " + DAY_NAMES_[dayKey_(date)] + '.') + ' Please pick one of their days.');
  }
  updateRow_(TABS_.SCHEDULE, row._row, { Name: person.name, Date: date, Day: dayKey_(date), 'Week Of': mondayOf_(date), Source: 'manual', Status: 'open' });
  moveOneOffsToWeek_([row], mondayOf_(date));
  markAssigned_(row.id, managerName_(req.by), { name: row.name, date: row.date });
  log_(managerName_(req.by), 'task assigned', row.title + ' to ' + person.name + ' on ' + date);
  return { task: managerTaskView_(requireRow_(row.id)) };
}

/**
 * A manager checks off a missed task: it got done after all, just not checked. It counts as done by whoever
 * had it, or by the manager when nobody did. Anything still to come, or today's, is checked off by whoever has it.
 */
function apiMgrTaskDone_(req) {
  var row = requireRow_(req.id);
  if (row.status === 'done') return { task: managerTaskView_(row) }; // a repeat tap or a retry changes nothing
  if (row.status !== 'missed') fail_('Only a missed task can be checked off here. Anything else is checked off by whoever has it.');
  var by = managerName_(req.by);
  var who = row.name || by;
  var now = Now_();
  updateRow_(TABS_.SCHEDULE, row._row, { Status: 'done', 'Done At': now, 'Done By': who });
  var item = row.oneOffId ? oneOffNamed_(row.oneOffId) : null;
  if (item && item.status !== 'deleted') updateRow_(TABS_.ONE_OFFS, item._row, { Status: 'done', 'Done By': who, 'Done At': now });
  log_(by, 'missed task checked off', row.title + ' (' + row.date + (row.name ? ', ' + row.name : '') + ')');
  return { task: managerTaskView_(requireRow_(row.id)) };
}

/**
 * A manager just put this on someone's list, their own included: they get an email within a few minutes
 * (assignedEmails_), and it's marked New for them until they say they've seen it. Not when they already had it that day.
 */
function markAssigned_(rowId, by, had) {
  var row = scheduleRows_().filter(function (one) {
    return one.id === rowId;
  })[0];
  if (!row || !row.name || row.status !== 'open') return;
  if (had && had.name === row.name && had.date === row.date) return;
  ensureColumns_(TABS_.SCHEDULE, ['Assigned By', 'Assigned To', 'Assigned At', 'Told At', 'Seen At']);
  var now = Now_();
  updateRow_(TABS_.SCHEDULE, row._row, { 'Assigned By': by, 'Assigned To': row.name, 'Assigned At': now, 'Told At': '', 'Seen At': '' });
  PropertiesService.getScriptProperties().setProperty(PROP_ASSIGNED_, String(now.getTime()));
}

/**
 * A manager takes a task off the schedule, whether it's on someone's list, uncovered or missed: it no longer
 * shows or counts anywhere. It stays on the tab as 'removed', so matching doesn't make it again. Only that
 * day's goes: a repeating task is back the next time it's due, and a project is still on the Projects list.
 * A one-off is gone for good. Anything checked off stays, since it's the record of who did it.
 */
function apiMgrTaskRemove_(req) {
  var wanted = text_(req.id);
  var row = scheduleRows_().filter(function (candidate) {
    return candidate.id === wanted;
  })[0];
  if (!row) return { removed: false }; // already gone: a repeat tap or a retry
  if (row.status === 'done') fail_("That one is already checked off, so it can't be deleted.");
  updateRow_(TABS_.SCHEDULE, row._row, { Status: 'removed' });
  var item = row.oneOffId ? oneOffNamed_(row.oneOffId) : null;
  if (item && item.status !== 'deleted') updateRow_(TABS_.ONE_OFFS, item._row, { Status: 'deleted' });
  log_(managerName_(req.by), row.status === 'missed' ? 'missed task deleted' : 'task deleted', row.title + ' (' + row.date + (row.name ? ', ' + row.name : ', nobody on it') + ')');
  return { removed: true };
}

/** The day a set row was first down for, from its key. '' for anything else. */
function setKeyDate_(row) {
  var parts = row.id.split('|');
  return parts[0] === 'set' ? parts[2] : '';
}

/**
 * Re-runs matching for rows still up for grabs: not done, not manual, and either on a
 * later day or uncovered today. Work already on someone's list today stays with them.
 * Rolled rows keep their place too, since their key points at an earlier day, and so does
 * cover for a set day that has passed, since matching only makes set rows for days to come.
 */
function apiMgrRebuild_(req) {
  var weekOf = requireMonday_(req.weekOf);
  var info = nowInfo_();
  if (addDays_(weekOf, 6) < info.date) fail_('That week is already over.');
  requireFromFirstWeek_(weekOf);
  if (!isPublished_(weekOf) && !pastDeadline_(weekOf, info)) fail_(isHeld_(weekOf) ? "That week is on hold, so it hasn't been built yet." : "That week's schedule hasn't been built yet. It builds Friday at 7 AM.");

  var rows = scheduleForWeek_(weekOf);
  var coversPastSetDay = function (row) {
    var keyDate = setKeyDate_(row);
    return !!keyDate && keyDate < info.date;
  };
  var isReleased = function (row) {
    if (row.status !== 'open' || row.source === 'manual' || row.source === 'carry' || coversPastSetDay(row)) return false;
    return row.date > info.date || (row.date === info.date && !row.name);
  };
  var released = rows.filter(isReleased);
  var kept = rows.filter(function (row) {
    return !isReleased(row);
  });
  var fresh = matchWeek_(weekOf, kept); // worked out first, so a failure here loses nothing

  var stuck = kept.filter(function (row) {
    return (row.source === 'carry' || coversPastSetDay(row)) && !row.name && row.status === 'open' && row.date >= info.date;
  });
  var stuckRows = [];
  if (stuck.length) {
    var input = matchInput_(weekOf);
    input.open = stuck.map(function (row) {
      return openRow_(row);
    });
    input.locked = kept
      .filter(function (row) {
        return row.name;
      })
      .map(rowForScheduler_)
      .concat(
        fresh.filter(function (row) {
          return row.name;
        })
      );
    stuckRows = schedFillOpen(input).rows;
  }

  saveFilledRows_(stuckRows); // these keep their row numbers only until the delete below
  deleteRows_(
    TABS_.SCHEDULE,
    released.map(function (row) {
      return row._row;
    })
  );
  appendRows_(TABS_.SCHEDULE, fresh.map(rowToCells_));
  markBuilt_(weekOf);
  log_(managerName_(req.by), 'matching re-run', 'Week of ' + weekOf + ': ' + fresh.length + ' rows');
  return {
    weekOf: weekOf,
    rows: fresh.length + stuckRows.length,
    unfilled: fresh.concat(stuckRows).filter(function (row) {
      return !row.name;
    }).length,
  };
}

/** Puts a week on hold: no deadline, nobody counts as late, and the Friday run waits. One week at a time. */
function apiMgrHoldWeek_(req) {
  var weekOf = requireMonday_(req.weekOf);
  if (isPublished_(weekOf)) fail_('That week has already been built.');
  var held = heldWeek_();
  if (held && held !== weekOf) fail_('The week of ' + monthDay_(held) + ' is still on hold. Please run it first.');
  PropertiesService.getScriptProperties().setProperty(PROP_HOLD_WEEK_, weekOf);
  req_().held = weekOf;
  log_(managerName_(req.by), 'week held', 'Week of ' + weekOf);
  return { held: weekOf };
}

/** Runs the week on hold now: builds it and sends the emails. The hold stays until that finishes, so a failed run can be run again. */
function apiMgrRunHeldWeek_(req) {
  var weekOf = heldWeek_();
  if (!weekOf) fail_('No week is on hold.');
  if (addDays_(weekOf, 6) < nowInfo_().date) {
    PropertiesService.getScriptProperties().deleteProperty(PROP_HOLD_WEEK_);
    req_().held = '';
    fail_('That week is already over, so nothing went out.');
  }
  weeklyRun_(weekOf);
  PropertiesService.getScriptProperties().deleteProperty(PROP_HOLD_WEEK_);
  req_().held = '';
  log_(managerName_(req.by), 'held week run', 'Week of ' + weekOf);
  return { weekOf: weekOf, rows: scheduleForWeek_(weekOf).length };
}

function apiMgrRemind_(req) {
  var weekOf = requireMonday_(req.weekOf);
  var sent = [];
  missingAvailability_(weekOf).forEach(function (person) {
    var went = bestEffort_('reminder to ' + person.name, function () {
      return mailReminder_(person, weekOf);
    });
    if (went) sent.push(person.name);
  });
  log_(managerName_(req.by), 'reminder sent', 'Week of ' + weekOf + ': ' + sent.join(', '));
  return { sent: sent };
}

/* ------------------------------------------------------------ managers: hours ---- */

/** An entry that needs someone to fix it: flagged, open from before today and no longer on the clock, or on top of another entry. */
function entryHasIssue_(entry, info) {
  if (entry.flag === 'missing') return true;
  if (!entry.outAt) return entry.date < info.date && !entryRunning_(entry, info.now);
  return entryOverlaps_(entry);
}

/** Shares time with another of their entries. Typed hours can't, so this takes a hand-made request or a sheet edit, and payroll would count it twice. */
function entryOverlaps_(entry) {
  if (!entry.outAt) return false;
  return hoursOf_(entry.name).some(function (other) {
    return other.id !== entry.id && other.outAt && entry.inAt.getTime() < other.outAt.getTime() && other.inAt.getTime() < entry.outAt.getTime();
  });
}

/** Logged far past what was scheduled that day, which is what a forgotten clock-out looks like. Once a manager has edited it, it's settled. */
function entryRunsLong_(entry) {
  if (!entry.outAt || entry.flag === 'edited') return false;
  var project = scheduleRowsAll_().some(function (row) {
    return row.projectId && row.name === entry.name && row.date === entry.date && row.status !== 'removed';
  });
  if (project) return false;
  var scheduled = 0;
  scheduleRows_().forEach(function (row) {
    if (row.name === entry.name && row.date === entry.date) scheduled += row.minutes;
  });
  var allowed = scheduled ? scheduled + LONG_SHIFT_EXTRA_MIN_ : LONG_SHIFT_UNSCHEDULED_MIN_;
  return (entry.outAt.getTime() - entry.inAt.getTime()) / 60000 > allowed;
}

/** HoursEntry, plus what a manager should look at before payroll. */
function managerEntryView_(entry) {
  var view = entryView_(entry);
  if (entryRunsLong_(entry)) view.long = true;
  if (entryOverlaps_(entry)) view.overlaps = true;
  return view;
}

/**
 * Everyone's tasks in a month, up to and including today: newest day first, then what got done in the
 * order it was checked off, then the rest in the usual task order.
 */
function hoursMonthTasks_(month, today) {
  var rows = sortRows_(
    scheduleRowsAll_().filter(function (row) {
      return row.name && row.status !== 'removed' && monthOf_(row.date) === month && row.date <= today;
    })
  );
  var order = Object.create(null);
  rows.forEach(function (row, i) {
    order[row.id] = i;
  });
  var doneTime = function (row) {
    return row.doneAt ? row.doneAt.getTime() : 0;
  };
  return rows.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    var aDone = a.status === 'done';
    var bDone = b.status === 'done';
    if (aDone !== bDone) return aDone ? -1 : 1;
    return (aDone ? doneTime(a) - doneTime(b) : 0) || order[a.id] - order[b.id];
  });
}

/** A task under a day on Manage > Hours. A check-off on a later day (a manager's Mark done, or past midnight) says which day. */
function hoursTaskView_(row) {
  var status = row.status === 'done' || row.status === 'missed' || row.status === 'returned' ? row.status : 'open';
  var doneAt = '';
  if (status === 'done' && row.doneAt) doneAt = dateString_(row.doneAt) === row.date ? timeLabel_(row.doneAt) : stampLabel_(row.doneAt);
  return {
    id: row.id,
    date: row.date,
    dayLabel: dayLabel_(row.date),
    title: row.title,
    status: status,
    doneAt: doneAt,
    minutes: row.minutes,
    covering: row.source === 'cover',
    rolled: !!row.rolledFrom,
    project: !!row.projectId,
    note: row.note,
  };
}

function apiMgrHours_(req) {
  var info = nowInfo_();
  var month = text_(req.month) ? requireMonth_(req.month) : info.month;
  var all = hoursRows_();
  var months = Object.create(null);
  months[info.month] = true;
  all.forEach(function (entry) {
    months[monthOf_(entry.date)] = true;
  });
  var inMonth = all.filter(function (entry) {
    return monthOf_(entry.date) === month;
  });

  // Everyone who isn't a manager shows up, even at zero. A manager shows up only with entries.
  var names = staff_()
    .filter(function (person) {
      return (person.active && person.type !== 'Manager') || inMonth.some(function (entry) {
        return entry.name === person.name;
      });
    })
    .map(function (person) {
      return person.name;
    });
  inMonth.forEach(function (entry) {
    if (names.indexOf(entry.name) < 0) names.push(entry.name);
  });

  // What each person had on the schedule that month up to today, and anything they wrote in, so each day's hours sit next to that day's work.
  var monthTasks = hoursMonthTasks_(month, info.date);
  var monthExtras = extraRows_().filter(function (row) {
    return monthOf_(row.date) === month && row.date <= info.date;
  });

  var people = names.map(function (name) {
    var entries = inMonth
      .filter(function (entry) {
        return entry.name === name;
      })
      .sort(newestFirst_);
    var tasks = monthTasks.filter(function (row) {
      return row.name === name;
    });
    return {
      name: name,
      total: totalHours_(entries),
      shifts: entries.length,
      issues: entries.filter(function (entry) {
        return entryHasIssue_(entry, info);
      }).length,
      entries: entries.map(managerEntryView_),
      done: tasks.filter(function (row) {
        return row.status === 'done';
      }).length,
      tasks: tasks.map(hoursTaskView_),
      extras: monthExtras
        .filter(function (row) {
          return row.name === name;
        })
        .map(function (row) {
          return { id: row.id, date: row.date, dayLabel: dayLabel_(row.date), text: row.text };
        }),
    };
  });
  return {
    month: month,
    label: monthYearLabel_(month),
    months: Object.keys(months)
      .sort()
      .reverse()
      .map(function (key) {
        return { month: key, label: monthYearLabel_(key) };
      }),
    people: people,
    totalIssues: people.reduce(function (sum, person) {
      return sum + person.issues;
    }, 0),
  };
}

function apiMgrHoursAdd_(req) {
  var person = requireStaff_(req.name);
  var info = nowInfo_();
  var date = requireDate_(req.date, 'date');
  var inAt = wallToDate_(date, requireTime_(req.start, 'start'));
  var outAt = shiftEnd_(date, inAt, requireTime_(req.end, 'end'), info);
  checkShift_(person.name, inAt, outAt, null, info);
  var by = managerName_(req.by);
  var id = newId_('H-');
  appendHoursRow_({
    ID: id,
    Date: wallToDate_(date, '00:00'),
    Name: person.name,
    In: inAt,
    Out: outAt,
    Source: 'manual',
    Flag: 'edited',
    Note: cleanText_(req.note, MAX_TEXT_),
    'Edited By': by,
    'Edited At': info.now,
  });
  log_(by, 'hours added', person.name + ', ' + dayLabel_(date) + ', ' + timeLabel_(inAt) + ' - ' + timeLabel_(outAt));
  return { entry: entryView_(requireEntry_(id)) };
}

/** Change any of date, start, end and note. A blank end reopens the entry. */
function apiMgrHoursEdit_(req) {
  var entry = requireEntry_(req.id);
  var info = nowInfo_();
  var date = req.date !== undefined ? requireDate_(req.date, 'date') : entry.date;
  var start = req.start !== undefined ? requireTime_(req.start, 'start') : denver_(entry.inAt, 'HH:mm');
  var endGiven = req.end !== undefined;
  var endBlank = endGiven && !text_(req.end);
  var end = endGiven ? (endBlank ? '' : requireTime_(req.end, 'end')) : entry.outAt ? denver_(entry.outAt, 'HH:mm') : '';
  var inAt = wallToDate_(date, start);
  var outAt = end ? shiftEnd_(date, inAt, end, info) : null;
  if (outAt) checkShift_(entry.name, inAt, outAt, entry.id, info);

  var by = managerName_(req.by);
  var fields = { Date: wallToDate_(date, '00:00'), In: inAt, Out: outAt || '', Flag: 'edited', 'Edited By': by, 'Edited At': info.now };
  if (req.note !== undefined) fields.Note = cleanText_(req.note, MAX_TEXT_);
  updateRow_(TABS_.HOURS, entry._row, fields);
  log_(by, 'hours edited', entry.name + ', ' + dayLabel_(date) + ', ' + timeLabel_(inAt) + (outAt ? ' - ' + timeLabel_(outAt) : ''));
  return { entry: entryView_(requireEntry_(entry.id)) };
}

function apiMgrHoursDelete_(req) {
  var entry = requireEntry_(req.id);
  deleteRows_(TABS_.HOURS, [entry._row]);
  log_(managerName_(req.by), 'hours deleted', entry.name + ', ' + dayLabel_(entry.date) + ', ' + timeLabel_(entry.inAt) + (entry.outAt ? ' - ' + timeLabel_(entry.outAt) : ''));
  return {};
}
