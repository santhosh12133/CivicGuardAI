// Downloads and printing. The browser's print window also saves a PDF.

export const saveFile = (content, name) => {
  const url = URL.createObjectURL(content instanceof Blob ? content : new Blob([content], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

/** Prints a page of its own; `fill(page, element)` puts the content into its body. */
const printPage = (title, fill) => {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0";
  document.body.append(frame);
  const page = frame.contentDocument;
  page.title = title;
  // Text only ever goes in as text, so nothing in it can run.
  const element = (tag, css, text) => {
    const node = page.createElement(tag);
    if (css) node.style.cssText = css;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  };
  page.body.append(element("h1", "font:600 15pt/1.35 Arial,sans-serif;margin:0 0 14pt", title));
  fill(page, element);
  frame.contentWindow.addEventListener("afterprint", () => frame.remove());
  frame.contentWindow.focus();
  frame.contentWindow.print();
};

export const printLetter = (subject, text) =>
  printPage(subject, (page, element) => page.body.append(element("div", "font:11pt/1.5 Arial,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere", text)));

/** A table for the crew: `columns` are [name, value of a row, width]. */
export const printTable = (title, note, columns, rows) =>
  printPage(title, (page, element) => {
    page.body.append(element("p", "font:10pt/1.4 Arial,sans-serif;margin:0 0 10pt", note));
    const table = element("table", "width:100%;border-collapse:collapse;font:9pt/1.35 Arial,sans-serif;table-layout:fixed");
    const head = element("thead", "display:table-header-group"); // again on every sheet
    const line = (tag, texts) => {
      const row = element("tr", "break-inside:avoid");
      texts.forEach((text, i) => row.append(element(tag, `border:0.5pt solid #777;padding:4pt;text-align:left;vertical-align:top;overflow-wrap:anywhere;${columns[i][2] ? `width:${columns[i][2]}` : ""}`, text)));
      return row;
    };
    head.append(line("th", columns.map(([name]) => name)));
    const body = element("tbody");
    rows.forEach((row) => body.append(line("td", columns.map(([, value]) => value(row)))));
    table.append(head, body);
    page.body.append(table);
  });
