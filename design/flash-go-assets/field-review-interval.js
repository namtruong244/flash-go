/**
 * @schema 2.11
 * @input days: number = 4
 * @input color: color = #CDE990
 * @input neutral: color = #77938A
 */
const marks=[];
const distance=(pencil.width-10)/14;
for(let i=0;i<=14;i++){
 const selected=i===pencil.input.days;
 const size=selected?10:4;
 marks.push({type:"ellipse",name:i===0?"Today":"Day "+i,x:5+i*distance-size/2,y:(pencil.height-size)/2,width:size,height:size,fill:selected?pencil.input.color:pencil.input.neutral});
}
return marks;