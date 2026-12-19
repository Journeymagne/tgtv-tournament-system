const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");

test("failed discussion page can be retried without losing the current page", async () => {
  const source = fs.readFileSync(require.resolve("../../public/faq/faq.js"), "utf8");
  const load = source.slice(source.indexOf("async function loadQuestions("), source.indexOf("function confirmQuestionDelete("));
  const click = source.slice(source.indexOf("if(b.dataset.questionPage)"), source.indexOf("if(b.dataset.bookmark)", source.indexOf("if(b.dataset.questionPage)")));
  const api = async () => {
    if (++attempt === 1) throw new Error("offline");
    return { questions: [{ id: 52 }], pagination: { currentPage: 2 } };
  };
  let attempt = 0;
  const view = new Function("api", `
    let detailId=2,questionLoadSequence=0,questionPage=1,questionRows=[],questionPagination;
    const $=()=>({scrollIntoView(){}}),toast=()=>{},renderQuestions=()=>{};
    ${load}
    return { click: async b=>{ ${click} }, page:()=>questionPage };
  `)(api);
  const button = { dataset: { questionPage: "2" } };
  await view.click(button);
  assert.equal(button.disabled, false);
  assert.equal(view.page(), 1);
  await view.click(button);
  assert.equal(view.page(), 2);
});
