/* A link to 创建题组 › 更多选项 › 定制 (考试教练's line about the course's rules, #1642): the page opens with both folds open and that block in view. The request is one
   value in its own module, as the index builder's is (ui/index-focus.js): the page reads it as it opens and clears it. */
let asked = false;
export const requestGenerateCustom = () => { asked = true; };
/** Is 定制 asked for? Read without taking it, so a page that draws twice reads it twice. */
export const peekGenerateCustom = () => asked;
export const clearGenerateCustom = () => { asked = false; };
