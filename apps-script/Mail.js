/**
 * Mail.js: every email the site sends (SPEC section 10).
 *
 * All of it goes through sendMail_, which is where test mode lives: unless Settings.live
 * is TRUE, an email goes only to test_email with [TEST to <name>] in the subject. There's
 * no other path to MailApp, except the job-failure note, which only ever goes to test_email.
 * No dollar amounts, anywhere.
 */

/** Returns true if an email went out. A live email with no address on file just doesn't send. */
function sendMail_(to, who, subject, html) {
  var settings = settings_();
  var live = isTrue_(settings.live);
  var address = live ? text_(to) : text_(settings.test_email);
  if (!address) {
    log_('system', 'email not sent', 'No address for ' + who + ': ' + subject);
    return false;
  }
  var message = {
    to: address,
    subject: live ? subject : '[TEST to ' + who + '] ' + subject,
    htmlBody: html,
    body: plainText_(html),
    name: APP_NAME_,
  };
  var replyTo = text_(settings.reply_to);
  if (replyTo) message.replyTo = replyTo;
  MailApp.sendEmail(message);
  log_('system', 'email', who + ': ' + subject);
  return true;
}

/**
 * For an email that goes along with a person's own action. The action has already been
 * saved, so a mail problem is logged and doesn't come back to them as an error.
 */
function bestEffort_(what, send) {
  try {
    return send();
  } catch (err) {
    console.error('Email failed, ' + what + ': ' + ((err && err.stack) || err));
    log_('system', 'email failed', what + ': ' + ((err && err.message) || err));
    return false;
  }
}

/** At most a few alerts about one person per hour, so a script hammering the web app can't use up the day's mail quota before Friday's emails. */
function alertAllowed_(name) {
  var cache = CacheService.getScriptCache();
  var key = 'alerts_' + name;
  var count = Number(cache.get(key)) || 0;
  if (count >= ALERTS_PER_HOUR_) return false;
  cache.put(key, String(count + 1), 3600);
  return true;
}

/** Managers get one shared email. */
function sendToManagers_(subject, html) {
  var emails = parseList_(settings_().manager_emails);
  if (!emails.length) {
    emails = activeStaff_()
      .filter(function (person) {
        return person.type === 'Manager' && person.email;
      })
      .map(function (person) {
        return person.email;
      });
  }
  return sendMail_(emails.join(','), 'Managers', subject, html);
}

function plainText_(html) {
  return String(html)
    .replace(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g, '$2: $1')
    .replace(/<\/(p|div|tr|li|h1|h2|h3|table|ul)>/g, '\n')
    .replace(/<\/t[dh]>/g, '  ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** A deep link into the site. Emails sign people straight in, the way the site expects. */
function siteLink_(name, tab, week) {
  var base = text_(settings_().site_url) || DEFAULT_SITE_URL_;
  var query = [];
  if (name) query.push('me=' + encodeURIComponent(name));
  if (tab) query.push('tab=' + encodeURIComponent(tab));
  if (week) query.push('week=' + encodeURIComponent(week));
  return base + (query.length ? (base.indexOf('?') >= 0 ? '&' : '?') + query.join('&') : '');
}

/** Simple white page, navy button, short. */
function mailPage_(bodyHtml, button) {
  var action = '';
  if (button) {
    action =
      '<p style="margin:28px 0 8px"><a href="' +
      esc_(button.url) +
      '" style="background:#16324F;color:#ffffff;text-decoration:none;font-weight:600;padding:13px 22px;border-radius:12px;display:inline-block">' +
      esc_(button.label) +
      '</a></p>';
  }
  return (
    '<div style="background:#ffffff;color:#27323F;font-family:Inter,-apple-system,Segoe UI,Arial,sans-serif;font-size:16px;line-height:1.5;max-width:560px;margin:0 auto;padding:24px 20px">' +
    bodyHtml +
    action +
    '<p style="margin:28px 0 0;color:#5F6B7A;font-size:13px">' +
    esc_(APP_NAME_) +
    '</p></div>'
  );
}

function para_(text) {
  return '<p style="margin:0 0 14px">' + esc_(text) + '</p>';
}

function subhead_(text) {
  return '<h3 style="margin:22px 0 8px;font-size:16px;color:#0C1A2B">' + esc_(text) + '</h3>';
}

function list_(items) {
  return (
    '<ul style="margin:0 0 14px;padding-left:20px">' +
    items
      .map(function (item) {
        return '<li style="margin:0 0 4px">' + esc_(item) + '</li>';
      })
      .join('') +
    '</ul>'
  );
}

/** A plain table from header cells and rows of text. */
function table_(headers, rows) {
  var cell = function (tag, value, first) {
    return '<' + tag + ' style="text-align:' + (first ? 'left' : 'right') + ';padding:5px 14px 5px 0;border-bottom:1px solid #E5E9EF">' + esc_(value) + '</' + tag + '>';
  };
  var line = function (tag, values) {
    return (
      '<tr>' +
      values
        .map(function (value, index) {
          return cell(tag, value, index === 0);
        })
        .join('') +
      '</tr>'
    );
  };
  return '<table style="border-collapse:collapse;margin:0 0 14px">' + line('th', headers) + rows.map(line.bind(null, 'td')).join('') + '</table>';
}

/** Minutes as hours for a person to read: 340 -> '5.7'. */
function hoursText_(minutes) {
  return String(Math.round((minutes / 60) * 10) / 10);
}

function rowLine_(row) {
  return dayLabel_(row.date) + ': ' + row.title;
}

/* -------------------------------------------------------------------- staff ---- */

function availabilitySubject_(weekOf) {
  return APP_NAME_ + ': availability for the week of ' + monthDay_(weekOf);
}

/** Sent when the Friday run finds no availability. */
function mailMissedDeadline_(person, weekOf) {
  var html = mailPage_(
    para_(
      'Hi ' +
        firstName_(person.name) +
        ", we don't have your availability for the week of " +
        monthDay_(weekOf) +
        (isHeld_(weekOf) ? ' yet, and the schedule just went out.' : ' yet. It was due this morning at 7 AM and the schedule just went out.') +
        " Fill it out now and you'll pick up any tasks that are left."
    ),
    { label: 'Fill out availability', url: siteLink_(person.name, 'availability', weekOf) }
  );
  return sendMail_(person.email, person.name, availabilitySubject_(weekOf), html);
}

/** The Thursday heads-up, off by default. */
function mailHeadsUp_(person, weekOf) {
  var html = mailPage_(
    para_(
      'Hi ' +
        firstName_(person.name) +
        ', your availability for the week of ' +
        monthDay_(weekOf) +
        " is due tomorrow at 7 AM. If you don't send it in by then, you'll only get the tasks left over."
    ),
    { label: 'Fill out availability', url: siteLink_(person.name, 'availability', weekOf) }
  );
  return sendMail_(person.email, person.name, availabilitySubject_(weekOf), html);
}

/** The manager's "Send reminder now". It says what's true right now, before or after the deadline. */
function mailReminder_(person, weekOf) {
  var hello = 'Hi ' + firstName_(person.name) + ", we don't have your availability for the week of " + monthDay_(weekOf) + ' yet. ';
  var body = pastDeadline_(weekOf, nowInfo_())
    ? "The deadline has passed. Fill it out now and you'll pick up any tasks that are left."
    : 'It is due ' + deadlineLabel_(weekOf) + '.';
  var html = mailPage_(para_(hello + body), { label: 'Fill out availability', url: siteLink_(person.name, 'availability', weekOf) });
  return sendMail_(person.email, person.name, availabilitySubject_(weekOf), html);
}

function scheduleSubject_(weekOf) {
  return 'Your Koda schedule: week of ' + monthDay_(weekOf);
}

/** Each working day with its tasks. */
function mailYourWeek_(person, weekOf) {
  var rows = scheduleForWeek_(weekOf).filter(function (row) {
    return row.name === person.name;
  });
  var sections = weekDates_(weekOf)
    .map(function (date) {
      var dayRows = sortRows_(
        rows.filter(function (row) {
          return row.date === date;
        })
      );
      if (!dayRows.length) return '';
      return (
        subhead_(dayLabel_(date)) +
        list_(
          dayRows.map(function (row) {
            return row.title;
          })
        )
      );
    })
    .join('');
  var html = mailPage_(para_('Hi ' + firstName_(person.name) + ", here's your week.") + sections + para_('Remember to clock in and out.'), {
    label: 'Open ' + APP_NAME_,
    url: siteLink_(person.name, 'today'),
  });
  return sendMail_(person.email, person.name, scheduleSubject_(weekOf), html);
}

/**
 * An A-priority one-off that just landed on someone, moved to another of their days, or became A,
 * in a week that's already out. changes: [{ row, kind: 'added' | 'moved' | 'raised', from }].
 */
function mailNewTasks_(person, changes) {
  var info = nowInfo_();
  var when = function (date) {
    return date === info.date ? 'today' : dayLabel_(date);
  };
  var capital = function (text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  var rowsInOrder = sortRows_(changes.map(function (change) {
    return change.row;
  }));
  var sorted = rowsInOrder.map(function (row) {
    return changes.filter(function (change) {
      return change.row === row;
    })[0];
  });
  var note = function (change) {
    if (change.kind === 'moved') return 'Moved here from ' + when(change.from) + '.';
    if (change.kind === 'raised') return 'Now high priority.';
    return '';
  };
  var items = sorted
    .map(function (change) {
      var row = change.row;
      var extra = [note(change), row.details].filter(Boolean);
      return '<li style="margin:0 0 8px"><b>' + esc_(capital(when(row.date))) + ':</b> ' + esc_(row.title) + extra.map(function (line) {
        return '<br><span style="color:#5F6B7A">' + esc_(line) + '</span>';
      }).join('') + '</li>';
    })
    .join('');
  var first = sorted[0];
  var subject;
  if (sorted.length > 1) subject = 'Changes to your Koda list';
  else if (first.kind === 'moved') subject = 'Task moved to ' + when(first.row.date) + ': ' + first.row.title;
  else if (first.kind === 'raised') subject = 'Now high priority, ' + when(first.row.date) + ': ' + first.row.title;
  else subject = 'New task ' + (first.row.date === info.date ? 'today' : 'for ' + dayLabel_(first.row.date)) + ': ' + first.row.title;
  var allAdded = sorted.every(function (change) {
    return change.kind === 'added';
  });
  var hello = 'Hi ' + firstName_(person.name) + ', ';
  var intro = allAdded ? hello + (sorted.length === 1 ? 'a high-priority task was' : 'high-priority tasks were') + ' just added to your list.' : hello + 'there ' + (sorted.length === 1 ? 'is a change' : 'are changes') + ' to high-priority work on your list.';
  // The button opens what they need to see: today's list, or the week it's in.
  var allToday = rowsInOrder.every(function (row) {
    return row.date === info.date;
  });
  var nextWeek = rowsInOrder.every(function (row) {
    return row.weekOf > info.monday;
  });
  var link = allToday ? siteLink_(person.name, 'today') : siteLink_(person.name, 'schedule', nextWeek ? rowsInOrder[0].weekOf : '');
  var html = mailPage_(para_(intro) + '<ul style="margin:0 0 14px;padding-left:20px">' + items + '</ul>', { label: 'Open ' + APP_NAME_, url: link });
  return sendMail_(person.email, person.name, subject, html);
}

/** What one or more managers put on this person's list since their last email, soonest first. */
function mailAssigned_(person, rows) {
  var info = nowInfo_();
  var when = function (date) {
    return date === info.date ? 'today' : dayLabel_(date);
  };
  var sorted = sortRows_(rows).sort(function (a, b) {
    return compareText_(a.date, b.date);
  });
  var own = function (row) {
    return row.assignedBy === person.name;
  };
  // Everyone else by name, then "you" for what they put on their own list.
  var givers = sorted
    .filter(function (row) {
      return !own(row);
    })
    .map(function (row) {
      return firstName_(row.assignedBy);
    })
    .filter(function (name, index, all) {
      return all.indexOf(name) === index;
    });
  var others = givers.length;
  if (sorted.some(own)) givers.push('you');
  var who = givers.length > 1 ? givers.slice(0, -1).join(', ') + ' and ' + givers[givers.length - 1] : givers[0];
  var first = sorted[0];
  var count = sorted.length;
  var subject;
  if (others === givers.length) subject = count === 1 ? who + ' gave you a task for ' + when(first.date) + ': ' + first.title : who + ' gave you ' + count + ' tasks';
  else subject = count === 1 ? 'On your list for ' + when(first.date) + ': ' + first.title : 'New on your list: ' + count + ' tasks';
  var items = sorted
    .map(function (row) {
      var day = when(row.date);
      return (
        '<li style="margin:0 0 8px"><b>' +
        esc_(day.charAt(0).toUpperCase() + day.slice(1)) +
        ':</b> ' +
        esc_(row.title) +
        (row.details ? '<br><span style="color:#5F6B7A">' + esc_(row.details) + '</span>' : '') +
        '</li>'
      );
    })
    .join('');
  var intro = 'Hi ' + firstName_(person.name) + ', ' + who + ' put ' + (sorted.length === 1 ? 'this' : 'these') + ' on your list:';
  var allToday = sorted.every(function (row) {
    return row.date === info.date;
  });
  var nextWeek = sorted.every(function (row) {
    return row.weekOf > info.monday;
  });
  var link = allToday ? siteLink_(person.name, 'today') : siteLink_(person.name, 'schedule', nextWeek ? first.weekOf : '');
  var html = mailPage_(para_(intro) + '<ul style="margin:0 0 14px;padding-left:20px">' + items + '</ul>' + para_((sorted.length === 1 ? "It's" : "They're") + ' marked New on the site until you tap Got it.'), { label: 'Open ' + APP_NAME_, url: link });
  return sendMail_(person.email, person.name, subject, html);
}

function mailNothingThisWeek_(person, weekOf) {
  var html = mailPage_(para_('Hi ' + firstName_(person.name) + ", there's nothing on your list for the week of " + monthDay_(weekOf) + ', but thanks for sending your availability.'));
  return sendMail_(person.email, person.name, scheduleSubject_(weekOf), html);
}

/* ----------------------------------------------------------------- managers ---- */

/** Uncovered tasks, who didn't submit, and wanted against assigned hours. */
function mailManagerSummary_(weekOf) {
  var rows = scheduleForWeek_(weekOf);
  var uncovered = sortRows_(
    rows.filter(function (row) {
      return !row.name;
    })
  );
  var missing = missingAvailability_(weekOf).map(function (person) {
    return person.name;
  });
  var noEmail = activeStaff_()
    .filter(function (person) {
      return !person.email && person.type !== 'Manager';
    })
    .map(function (person) {
      return person.name;
    });
  var wantedLines = activeStaff_()
    .filter(function (person) {
      return person.type === 'Flexible';
    })
    .map(function (person) {
      var availability = availabilityRow_(person.name, weekOf);
      var assigned = rows
        .filter(function (row) {
          return row.name === person.name;
        })
        .reduce(function (sum, row) {
          return sum + row.minutes;
        }, 0);
      var wanted = !availability ? 'no answer' : availability.none ? "can't work" : String(availability.hoursWanted);
      return [person.name, wanted, hoursText_(assigned)];
    });

  var body = para_('The schedule for the week of ' + monthDay_(weekOf) + ' just went out.');
  body += subhead_('Uncovered tasks');
  body += uncovered.length ? list_(uncovered.map(rowLine_)) : para_('Nothing is uncovered.');
  body += subhead_("Didn't submit availability");
  body += para_(missing.length ? missing.join(', ') : 'Everyone submitted.');
  body += subhead_('Hours wanted and assigned');
  body += table_(['Name', 'Wanted', 'Assigned'], wantedLines);
  if (noEmail.length) body += para_('No email on file: ' + noEmail.join(', ') + '.');
  var unreadable = unreadableClosedDays_();
  if (unreadable.length) body += para_('These lines on the Closed Days tab are not dates we can read, so work was scheduled as usual: ' + unreadable.join(', ') + '. Please type them like 12/25/2026.');
  return sendToManagers_('Week of ' + monthDay_(weekOf) + ' schedule is out', mailPage_(body, { label: 'Open ' + APP_NAME_, url: siteLink_('', 'manage') }));
}

/** Work that stays put when it isn't done, like Floors. Nobody else gets it, so the managers have to hear about it. */
function mailManagerNotDone_(rows) {
  var body = para_("This wasn't checked off. It hasn't been given to anyone else. It shows as Missed on Manage, under the week of " + monthDay_(mondayOf_(rows[0].date)) + '.');
  body += list_(
    rows.map(function (row) {
      return rowLine_(row) + (row.name ? ' (' + row.name + ')' : ' (nobody had it)');
    })
  );
  return sendToManagers_('Not done: ' + rows.map(rowLine_).join('; '), mailPage_(body, { label: 'Open ' + APP_NAME_, url: siteLink_('', 'manage') }));
}

/** Someone said at clock-out that supplies are out or running low. Goes only to Settings.supplies_email. */
function mailSuppliesLow_(person, kinds, text, at) {
  var to = text_(settings_().supplies_email);
  if (!to) return false;
  var body = para_(person.name + " says we're out or running low" + (kinds.length ? ' (' + kinds.join(', ') + ')' : '') + ':');
  body += '<p style="margin:0 0 14px;font-size:18px;line-height:1.4;font-weight:600;color:#0C1A2B">' + esc_(text) + '</p>';
  body += para_('Said at clock-out, ' + stampLabel_(at) + '. It stays at the top of Manage, Overview until someone taps Got it.');
  var subject = 'Running low: ' + (text.length > 70 ? text.slice(0, 67) + '...' : text);
  return sendMail_(to, 'Supplies email', subject, mailPage_(body, { label: 'Open ' + APP_NAME_, url: siteLink_('', 'manage') }));
}

/** Someone is out of town, and what got covered or not. */
function mailManagerOutOfTown_(person, from, to, affected) {
  var body = para_(person.name + ' will be out of town ' + rangeLabel_(from, to) + '.');
  body += list_(
    affected.map(function (item) {
      return dayLabel_(item.date) + ': ' + item.title + ' - ' + (item.coveredBy ? 'covered by ' + item.coveredBy : 'not covered');
    })
  );
  return sendToManagers_(person.name + ' is out of town ' + rangeLabel_(from, to), mailPage_(body, { label: 'Open ' + APP_NAME_, url: siteLink_('', 'manage') }));
}

/**
 * A late submission, or a change after the deadline from someone who was on time: what they
 * picked up, anything they let go of that nobody has, and anything that no longer fits.
 */
function mailManagerLate_(person, weekOf, picked, dropped, late, overage) {
  var week = 'the week of ' + monthDay_(weekOf);
  var body = para_(late ? person.name + "'s availability for " + week + ' came in after the deadline.' : person.name + ' changed their availability for ' + week + ' after the deadline.');
  body += subhead_('Picked up');
  body += picked.length ? list_(picked) : para_('Nothing.');
  if (dropped.length) {
    body += subhead_('Let go, now uncovered');
    body += list_(dropped);
  }
  if (overage.length) {
    body += subhead_('No longer fits');
    body += list_(overage);
    body += para_('Nothing was moved for this. Use Manage to move it if it needs to change.');
  }
  var subject = person.name + (late ? "'s availability came in late: week of " : "'s availability changed: week of ") + monthDay_(weekOf);
  return sendToManagers_(subject, mailPage_(body, { label: 'Open ' + APP_NAME_, url: siteLink_('', 'manage') }));
}

/** Someone Flexible took back their out-of-town dates, and what they picked back up. */
function mailManagerBackInTown_(person, entry, restored) {
  var body = para_(person.name + ' is no longer out of town ' + rangeLabel_(entry.from, entry.to) + ' and picked these back up.');
  body += list_(restored.map(rowLine_));
  return sendToManagers_(person.name + ' is back in town ' + rangeLabel_(entry.from, entry.to), mailPage_(body, { label: 'Open ' + APP_NAME_, url: siteLink_('', 'manage') }));
}

/** Last month's totals per person, and any entries that still need a fix. */
function mailMonthlyHours_(month) {
  var info = nowInfo_();
  var entries = hoursRows_().filter(function (entry) {
    return monthOf_(entry.date) === month;
  });
  var totals = staff_()
    .filter(function (person) {
      return (person.active && person.type !== 'Manager') || entries.some(function (entry) {
        return entry.name === person.name;
      });
    })
    .map(function (person) {
      return [
        person.name,
        String(
          totalHours_(
            entries.filter(function (entry) {
              return entry.name === person.name;
            })
          )
        ),
      ];
    });
  var issues = entries.filter(function (entry) {
    return entryHasIssue_(entry, info);
  });
  var longOnes = entries.filter(entryRunsLong_);
  var body = para_('Hours for ' + monthYearLabel_(month) + '.');
  body += table_(['Name', 'Hours'], totals);
  body += subhead_('Needs a fix');
  body += issues.length
    ? list_(
        issues.map(function (entry) {
          var what = entry.outAt ? timeLabel_(entry.inAt) + ' - ' + timeLabel_(entry.outAt) + ', on top of another entry' : 'clocked in ' + timeLabel_(entry.inAt) + ', no clock-out';
          return entry.name + ': ' + dayLabel_(entry.date) + ', ' + what;
        })
      )
    : para_('Nothing needs a fix.');
  if (longOnes.length) {
    body += subhead_("Much longer than that day's tasks");
    body += list_(
      longOnes.map(function (entry) {
        return entry.name + ': ' + dayLabel_(entry.date) + ', ' + timeLabel_(entry.inAt) + ' - ' + timeLabel_(entry.outAt) + ', ' + entryHours_(entry) + ' hours';
      })
    );
  }
  return sendToManagers_(monthName_(month) + ' hours', mailPage_(body, { label: 'Open ' + APP_NAME_, url: siteLink_('', 'manage') }));
}

/** When an automation job throws. Only ever goes to test_email. */
function mailJobFailed_(job, err) {
  var address = text_(settings_().test_email);
  if (!address) return;
  MailApp.sendEmail({
    to: address,
    subject: APP_NAME_ + ': the ' + job + ' job failed',
    htmlBody: mailPage_(para_('The ' + job + ' job failed at ' + stampLabel_(Now_()) + '. It will try again on the next run.') + para_(String((err && err.message) || err))),
    body: 'The ' + job + ' job failed at ' + stampLabel_(Now_()) + '. It will try again on the next run.\n\n' + String((err && err.message) || err),
    name: APP_NAME_,
  });
}
