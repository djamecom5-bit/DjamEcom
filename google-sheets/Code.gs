/**
 * Paste this whole file in: Google Sheet > Extensions > Apps Script.
 * 1) Change SECRET below (any long random text) and use the SAME text in the admin panel > الإعدادات.
 * 2) Deploy > New deployment > type: Web app > Execute as: Me > Who has access: Anyone > Deploy.
 * 3) Copy the Web app URL into the admin panel > الإعدادات > Google Sheets.
 */
const SECRET = 'CHANGE_ME_TO_A_LONG_RANDOM_TEXT';
const SHEET = 'Orders';
const HEAD = ['الطلب', 'التاريخ', 'الاسم', 'الهاتف', 'الولاية', 'البلدية', 'العنوان', 'التوصيل', 'اللون', 'الكمية', 'سعر التوصيل', 'المجموع', 'الحالة', 'الموظف', 'التتبع', 'ملاحظات'];

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.secret !== SECRET) return out({ ok: false, error: 'secret' });
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = ss.getSheetByName(SHEET) || ss.insertSheet(SHEET);
    if (sh.getLastRow() === 0) {
      sh.appendRow(HEAD);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, HEAD.length).setFontWeight('bold').setBackground('#0f3d36').setFontColor('#ffffff');
      sh.setRightToLeft(true);
    }
    sh.getRange('A:A').setNumberFormat('@');   // ref as text
    sh.getRange('D:D').setNumberFormat('@');   // phone as text (keeps the leading 0)
    if (d.action === 'ping') return out({ ok: true });

    const rows = d.rows || [];
    const last = sh.getLastRow();
    const idx = {};
    if (last > 1) sh.getRange(2, 1, last - 1, 1).getValues().forEach((r, i) => (idx[String(r[0])] = i + 2));
    const append = [];
    rows.forEach((r) => {
      if (idx[r[0]]) sh.getRange(idx[r[0]], 1, 1, r.length).setValues([r]);
      else append.push(r);
    });
    if (append.length) sh.getRange(sh.getLastRow() + 1, 1, append.length, HEAD.length).setValues(append);
    return out({ ok: true, updated: rows.length });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
function out(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
