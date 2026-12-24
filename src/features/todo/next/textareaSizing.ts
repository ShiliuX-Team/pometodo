/** Grow to wrapped content; clearing height first also allows deletion to shrink it. */
export function resizeTextareaToContent(textarea:HTMLTextAreaElement):void {
  textarea.style.height="auto";
  const borderHeight=textarea.offsetHeight-textarea.clientHeight;
  textarea.style.height=`${textarea.scrollHeight+borderHeight}px`;
}
