(function(root){
  'use strict';

  function minutes(value){
    return Number.isFinite(value) && value>=0 ? value : null;
  }

  function estimateMinutes(samples=[], fallback=null){
    const recorded=samples.filter(value=>Number.isFinite(value) && value>0).sort((a,b)=>a-b);
    if(!recorded.length) return Number.isFinite(fallback) && fallback>0 ? fallback : null;
    const middle=Math.floor(recorded.length/2);
    const median=recorded.length%2 ? recorded[middle] : (recorded[middle-1]+recorded[middle])/2;
    return Math.max(1,Math.round(median));
  }

  function periodOf(event){
    return event.period==null || event.period==='' ? Infinity : (minutes(Number(event.period)) ?? Infinity);
  }

  function priorityOf(task){
    return Number.isFinite(task.priority) ? task.priority : 0;
  }

  // A time estimate ranks optional work. It never stops an active study session.
  // Spent minutes cover completed work in the window. Active elapsed time is separate.
  function plan({tasks=[], fixed=[], availableMinutes=null, spentMinutes=0, expectedSpentMinutes=null,
    activeKey=null, activeElapsedMinutes=0}={}){
    const events=fixed.slice().sort((a,b)=>periodOf(a)-periodOf(b));
    const priorityQueue=tasks.filter(task=>!task.done).sort((a,b)=>priorityOf(b)-priorityOf(a));
    const active=activeKey==null ? null : priorityQueue.find(task=>task.key===activeKey)||null;
    const available=minutes(availableMinutes);
    const spent=minutes(spentMinutes) ?? 0;
    const activeElapsed=active ? (minutes(activeElapsedMinutes) ?? 0) : 0;
    const activeEstimate=minutes(active?.minutes);
    const activeOverrun=activeEstimate==null ? 0 : Math.max(0,activeElapsed-activeEstimate);
    const expectedSpent=minutes(expectedSpentMinutes);
    const paceDelta=expectedSpent==null ? (activeOverrun>0 ? -activeOverrun : null) : expectedSpent-spent-activeOverrun;
    const pace=paceDelta==null ? 'unknown' : Math.round(paceDelta)===0 ? 'steady' : paceDelta>0 ? 'ahead' : 'behind';
    const remainingMinutes=available==null ? null : Math.max(0,available-spent-activeElapsed);
    let unallocated=remainingMinutes;
    let deferredByEstimate=false;
    const current=[], afterClass=[], waiting=[], extra=[], nextDay=[], suggestedMove=[];

    if(active){
      current.push(active);
      if(unallocated!=null && activeEstimate!=null){
        unallocated-=Math.max(0,activeEstimate-activeElapsed);
      }
    }

    // Keep higher-priority work in the current window before offering smaller alternatives.
    priorityQueue.forEach(task=>{
      if(task===active) return;
      if(task.placement==='next-day'){
        nextDay.push(task);
      }else if(task.ready==='waiting'){
        waiting.push(task);
      }else if(task.ready==='after-class' || task.placement==='after-class'){
        afterClass.push(task);
      }else if(task.placement==='extra'){
        extra.push(task);
      }else{
        const estimate=minutes(task.minutes);
        if(!current.length || task.protected || (!deferredByEstimate && (unallocated==null || estimate==null || estimate<=unallocated))){
          current.push(task);
          if(unallocated!=null && estimate!=null) unallocated-=estimate;
        }else{
          deferredByEstimate=true;
          extra.push(task);
          if(pace==='behind') suggestedMove.push(task);
        }
      }
    });

    return {primary:current[0]||null, active, current, afterClass, waiting, extra, nextDay,
      fixed:events, remainingMinutes, spareMinutes:unallocated==null ? null : Math.max(0,unallocated),
      pace, paceDelta, activeOverrun, suggestedMove};
  }

  root.StudyRhythm=Object.freeze({estimateMinutes,plan});
})(typeof window==='undefined' ? globalThis : window);
