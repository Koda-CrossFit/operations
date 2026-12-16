/**
 * Config.js: tab names, column headers and constants (SPEC sections 4 and 8).
 *
 * Plain values only, so this file loads safely in any order. All Apps Script files
 * share one global scope: everything here ends in an underscore and is read inside
 * functions, never at the top level of another file.
 */

var TZ_ = 'America/Denver';
var APP_NAME_ = 'Koda Operations';
var DEFAULT_SITE_URL_ = 'https://koda-crossfit.github.io/operations/';

var TABS_ = {
  STAFF: 'Staff',
  TASKS: 'Tasks',
  ONE_OFFS: 'One-Offs',
  AVAILABILITY: 'Availability',
  TIME_OFF: 'Time Off',
  SCHEDULE: 'Schedule',
  HOURS: 'Hours',
  MONTHLY: 'Monthly Hours',
  LOG: 'Log',
  SETTINGS: 'Settings',
  CLOSED: 'Closed Days',
  EXTRA: 'Extra Work',
  PROJECTS: 'Projects',
  SUPPLIES: 'Supplies',
};

/** Every tab but Monthly Hours, which is laid out by hand in Seed.js. A run's one batched read (readBatch_ in Util.js) asks for each of these. */
var HEADERS_ = {
  Staff: ['Rank', 'Name', 'Email', 'Type', 'Set Days', 'Set Tasks', 'Active', 'Notes'],
  Tasks: ['ID', 'Task', 'Details', 'How Frequent', 'Priority', 'Minutes', 'Days', 'Flex Days', 'Active', 'Every', 'Starts'],
  'One-Offs': ['ID', 'Added', 'Added By', 'Task', 'Details', 'Priority', 'Minutes', 'Week Of', 'Day', 'Who', 'Status', 'Done By', 'Done At'],
  Availability: ['Week Of', 'Name', 'Submitted At', 'Late', 'None', 'Hours Wanted', 'Slots', 'Readable', 'Notes'],
  'Time Off': ['ID', 'Name', 'From', 'To', 'Note', 'Added At', 'Status'],
  Schedule: ['ID', 'Week Of', 'Date', 'Day', 'Name', 'Task ID', 'One-Off ID', 'Task', 'Details', 'Priority', 'Minutes', 'Source', 'Status', 'Done At', 'Done By', 'Note', 'Rolled From', 'Project ID', 'Assigned By', 'Assigned To', 'Assigned At', 'Told At', 'Seen At'],
  Hours: ['ID', 'Date', 'Name', 'In', 'Out', 'Hours', 'Source', 'Flag', 'Note', 'Edited By', 'Edited At'],
  Log: ['Time', 'Who', 'Action', 'Details'],
  Settings: ['Key', 'Value', 'Notes'],
  'Closed Days': ['Date', 'Note'],
  'Extra Work': ['ID', 'Date', 'Name', 'Work', 'Added At'],
  Projects: ['ID', 'Order', 'Project', 'Details', 'Who', 'Status', 'Added', 'Added By', 'Done By', 'Done At'],
  Supplies: ['ID', 'Added At', 'Name', 'Category', 'What', 'Status', 'Done By', 'Done At'],
};

var TEXT_FORMAT_ = '@'; // plain text, so Sheets leaves '2026-11-09' and '09:00' alone
var DATE_FORMAT_ = 'yyyy-mm-dd';
var STAMP_FORMAT_ = 'yyyy-mm-dd h:mm am/pm';
var HOURS_FORMAT_ = '0.00';

/**
 * Number format per column, set on every write. Anything not listed stays automatic.
 * Free text is plain text as well as dates, since Sheets would otherwise turn a note like
 * "3/4" into a date and "10:30" into a time. The batched read sends dates as numbers, so a number
 * in a stamp or date column here reads back as a date (batchCell_ in Util.js).
 */
var COLUMN_FORMATS_ = {
  Staff: { 'Set Days': TEXT_FORMAT_, 'Set Tasks': TEXT_FORMAT_, Notes: TEXT_FORMAT_ },
  Tasks: { ID: TEXT_FORMAT_, Task: TEXT_FORMAT_, Details: TEXT_FORMAT_, 'How Frequent': TEXT_FORMAT_, Priority: TEXT_FORMAT_, Days: TEXT_FORMAT_, Starts: TEXT_FORMAT_ },
  'One-Offs': { ID: TEXT_FORMAT_, Added: STAMP_FORMAT_, Task: TEXT_FORMAT_, Details: TEXT_FORMAT_, Priority: TEXT_FORMAT_, 'Week Of': TEXT_FORMAT_, Day: TEXT_FORMAT_, Who: TEXT_FORMAT_, 'Done At': STAMP_FORMAT_ },
  Availability: { 'Week Of': TEXT_FORMAT_, 'Submitted At': STAMP_FORMAT_, Slots: TEXT_FORMAT_, Readable: TEXT_FORMAT_, Notes: TEXT_FORMAT_ },
  'Time Off': { ID: TEXT_FORMAT_, From: TEXT_FORMAT_, To: TEXT_FORMAT_, Note: TEXT_FORMAT_, 'Added At': STAMP_FORMAT_ },
  Schedule: { ID: TEXT_FORMAT_, 'Week Of': TEXT_FORMAT_, Date: TEXT_FORMAT_, Day: TEXT_FORMAT_, 'Task ID': TEXT_FORMAT_, 'One-Off ID': TEXT_FORMAT_, Task: TEXT_FORMAT_, Details: TEXT_FORMAT_, Priority: TEXT_FORMAT_, 'Done At': STAMP_FORMAT_, Note: TEXT_FORMAT_, 'Rolled From': TEXT_FORMAT_, 'Project ID': TEXT_FORMAT_, 'Assigned At': STAMP_FORMAT_, 'Told At': STAMP_FORMAT_, 'Seen At': STAMP_FORMAT_ },
  Hours: { ID: TEXT_FORMAT_, Date: DATE_FORMAT_, In: STAMP_FORMAT_, Out: STAMP_FORMAT_, Hours: HOURS_FORMAT_, Note: TEXT_FORMAT_, 'Edited At': STAMP_FORMAT_ },
  Log: { Time: STAMP_FORMAT_, Action: TEXT_FORMAT_, Details: TEXT_FORMAT_ },
  Settings: { Value: TEXT_FORMAT_ },
  'Closed Days': { Date: TEXT_FORMAT_, Note: TEXT_FORMAT_ },
  'Extra Work': { ID: TEXT_FORMAT_, Date: TEXT_FORMAT_, Work: TEXT_FORMAT_, 'Added At': STAMP_FORMAT_ },
  Projects: { ID: TEXT_FORMAT_, Project: TEXT_FORMAT_, Details: TEXT_FORMAT_, Who: TEXT_FORMAT_, Status: TEXT_FORMAT_, Added: STAMP_FORMAT_, 'Done At': STAMP_FORMAT_ },
  Supplies: { ID: TEXT_FORMAT_, 'Added At': STAMP_FORMAT_, Category: TEXT_FORMAT_, What: TEXT_FORMAT_, Status: TEXT_FORMAT_, 'Done At': STAMP_FORMAT_ },
};

/** Columns read back as 'YYYY-MM-DD', whatever Sheets turned them into. A number in one of these reads back as a date too. */
var DATE_COLUMNS_ = {
  Tasks: ['Starts'],
  'One-Offs': ['Week Of'],
  Availability: ['Week Of'],
  'Time Off': ['From', 'To'],
  Schedule: ['Week Of', 'Date', 'Rolled From'],
  Hours: ['Date'],
  'Closed Days': ['Date'],
  'Extra Work': ['Date'],
};

/** Starting widths in pixels, so a person can read each tab without resizing it. */
var COLUMN_WIDTHS_ = {
  Staff: { Rank: 50, Name: 130, Email: 220, Type: 80, 'Set Days': 120, 'Set Tasks': 120, Active: 60, Notes: 280 },
  Tasks: { ID: 50, Task: 300, Details: 420, 'How Frequent': 110, Priority: 70, Minutes: 70, Days: 200, 'Flex Days': 70, Active: 60, Every: 60, Starts: 90 },
  'One-Offs': { ID: 110, Added: 150, 'Added By': 90, Task: 280, Details: 320, Priority: 70, Minutes: 70, 'Week Of': 90, Day: 60, Who: 140, Status: 70, 'Done By': 90, 'Done At': 150 },
  Availability: { 'Week Of': 90, Name: 110, 'Submitted At': 150, Late: 60, None: 60, 'Hours Wanted': 90, Slots: 240, Readable: 280, Notes: 280 },
  'Time Off': { ID: 110, Name: 110, From: 90, To: 90, Note: 260, 'Added At': 150, Status: 80 },
  Schedule: { ID: 220, 'Week Of': 90, Date: 90, Day: 50, Name: 110, 'Task ID': 60, 'One-Off ID': 110, Task: 280, Details: 320, Priority: 70, Minutes: 60, Source: 70, Status: 70, 'Done At': 150, 'Done By': 90, Note: 240, 'Rolled From': 90, 'Project ID': 110, 'Assigned By': 90, 'Assigned To': 90, 'Assigned At': 150, 'Told At': 150, 'Seen At': 150 },
  Hours: { ID: 110, Date: 90, Name: 110, In: 150, Out: 150, Hours: 60, Source: 70, Flag: 70, Note: 260, 'Edited By': 90, 'Edited At': 150 },
  Log: { Time: 150, Who: 110, Action: 130, Details: 520 },
  Settings: { Key: 160, Value: 300, Notes: 480 },
  'Closed Days': { Date: 90, Note: 240 },
  'Extra Work': { ID: 110, Date: 90, Name: 110, Work: 480, 'Added At': 150 },
  Projects: { ID: 110, Order: 60, Project: 320, Details: 380, Who: 140, Status: 70, Added: 150, 'Added By': 90, 'Done By': 90, 'Done At': 150 },
  Supplies: { ID: 110, 'Added At': 150, Name: 110, Category: 150, What: 420, Status: 70, 'Done By': 90, 'Done At': 150 },
};

var SERIAL_ZERO_MS_ = -2209161600000; // 1899-12-30 as UTC, the day Sheets counts its dates from
var SERIAL_MAX_ = 2958465; // 9999-12-31, as far as a date goes. A bigger number in a date column is just a number
var NO_ROLL_TASKS_ = ['T15']; // Floors: left undone, it's marked missed and the managers hear about it, and it never moves to anyone else
var TASK_EVERY_MAX_ = 12; // the Every column: weeks between runs. The site offers 1 or 2; the sheet takes up to this
var TASK_MOVE_FLEX_ = 6; // a weekly task added on the site that may move goes anywhere in its week...
var TASK_MOVE_FLEX_MULTI_ = 1; // ...or a day either side, when it's on more than one day a week
var FLEX_DAYS_MAX_ = 366; // anything bigger in the Flex Days column is a date someone typed, not a real number of days

var DAY_KEYS_ = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
var DAY_NAMES_ = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
var MONTH_NAMES_ = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

var WEEKS_AHEAD_ = 6; // Mondays offered on the Availability tab
var WEEKS_MAX_AHEAD_ = 52; // the furthest out anyone can save availability
var HOURS_WANTED_MAX_ = 40;
var DAY_HOURS_MAX_ = 16; // the most hours anyone can offer in one day
var ONE_OFF_MAX_MINUTES_ = 960;

var MAX_TITLE_ = 120;
var MAX_TEXT_ = 500; // details and notes
var MAX_NAME_ = 80;
var MAX_CODE_ = 64;

var DEADLINE_TIME_ = '07:00'; // Friday at this time closes next week's availability
var HEADS_UP_TIME_ = '13:45'; // Thursday at this time, the reminder to anyone missing availability
var NIGHTLY_TIME_ = '00:30';
var MONTHLY_TIME_ = '07:00';

var AT_MAX_PAST_MS_ = 12 * 60 * 60 * 1000; // a queued clock tap can be this old...
var AT_MAX_AHEAD_MS_ = 5 * 60 * 1000; // ...and this far ahead of the server's clock
var HOURS_ADD_MAX_AGE_DAYS_ = 45;
var SHIFT_MAX_HOURS_ = 16;
var OPEN_SHIFT_MAX_HOURS_ = 12; // an open entry from an earlier day counts as on the clock for this long, so a shift can run past midnight
var LONG_SHIFT_EXTRA_MIN_ = 120; // logged this far past what was scheduled, Manage > Hours points it out...
var LONG_SHIFT_UNSCHEDULED_MIN_ = 480; // ...and this long on a day with nothing scheduled

var ASSIGN_EMAIL_WAIT_MS_ = 5 * 60 * 1000; // after the last task a manager hands out, so several in a row make one email each
var ASSIGN_EMAIL_KEEP_MS_ = 24 * 60 * 60 * 1000; // a person we couldn't email gets tried again for a day, then not
var ALERTS_PER_HOUR_ = 5; // manager alerts about one person, so a script hammering the web app can't use up the mail quota
var MANAGER_MAX_TRIES_ = 8;
var MANAGER_LOCK_SECONDS_ = 15 * 60;
var LOCK_WAIT_MS_ = 20000;
var JOB_ALERT_SECONDS_ = 60 * 60; // at most one failure email per job per hour

/** Script Properties. Never the sheet, never the repo. */
var PROP_SHEET_ID_ = 'SHEET_ID';
var PROP_MANAGER_CODE_ = 'MANAGER_CODE';
var PROP_BUILT_PREFIX_ = 'BUILT_'; // BUILT_2026-11-09 holds when that week was built, which is what "published" means
var PROP_WEEK_PREFIX_ = 'RUN_WEEK_'; // RUN_WEEK_2026-11-09_DONE and its step markers
var PROP_THURSDAY_PREFIX_ = 'RUN_THU_';
var PROP_HOLD_WEEK_ = 'HOLD_WEEK'; // a Monday: that week has no deadline and doesn't build until a manager runs it
var PROP_NIGHTLY_ = 'RUN_NIGHT'; // the date of the last nightly run
/** Tabs added after the first setup, and the Script Property that says the sheet has each one. Until it does, nothing reads that tab, so an older sheet keeps working. */
var LATE_TABS_ = { Projects: 'PROJECTS_TAB', Supplies: 'SUPPLIES_TAB' };
var SUPPLY_KINDS_ = ['Cleaning', 'Retail', 'Other'];
var SUPPLIES_EMAIL_NOTE_ = 'Who gets an email when someone says supplies are out or running low. Blank sends none.';
var PROP_ASSIGNED_ = 'ASSIGN_EMAILS'; // when a manager last put a task on someone's list, until those emails have gone out
var PROP_MONTHLY_ = 'RUN_MONTH'; // the month, as 2026-11, whose first-of-the-month email has gone out

var SOURCE_TAB_ = 'employees and rankings';
var MONTHLY_ROWS_ = 40; // ready-made rows on the Monthly Hours tab, one per line of the Staff tab
