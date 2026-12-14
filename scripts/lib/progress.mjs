// The browser receives only user-facing progress; diagnostics remain in job files for the AI.
export function publicProgress(state){
  const status=state.status;
  let message={demo:'正在处理演示任务',discover:'正在准备所需信息',create:'正在创建人群',portraits:'正在导出画像',report:'正在整理表格',delete:'正在删除所选人群'}[state.action]||'正在处理';
  if(/核对最终|核对删除结果|核对结果/.test(state.stage||'')||state.total>0&&state.counts.completed>=state.total&&status==='running')message='正在核对结果';
  if(status==='starting')message='任务即将开始';
  if(status==='complete')message='任务已完成，可回到对话查看结果';
  if(status==='paused')message='需要继续时，告诉AI即可';
  if(status==='pausing')message='正在等待当前步骤结束';
  if(['stopped','interrupted'].includes(status))message='已保留当前进度';
  return{id:state.id,title:state.title,status,demo:!!state.demo,total:state.total,completed:state.counts.completed,message};
}
