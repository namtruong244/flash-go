/** @schema 2.28 */
const out=[],size=pencil.width,h=pencil.height,mini=h<60,N=Math.floor(size/(mini?4:5)),seed=mini?3:1;
function peak(x,a,w){return Math.exp(-Math.pow((x-a)/w,2))}
for(let i=0;i<N;i++){
const x=i/N,strength=.03+.55*peak(x,.108,.019)+.8*peak(x,.29,.096)+.48*peak(x,.42,.115)+.19*peak(x,.576,.055)+.48*peak(x,.761,.027)+.5*peak(x,.833,.049);
const amp=Math.min(h,Math.max(3,h*strength*(.52+.48*Math.abs(Math.sin(76*x*seed+13*Math.cos(51*x))))));
out.push({type:"rectangle",x:i*size/N,y:(h-amp)/2,width:mini?2:3,height:amp,cornerRadius:1,fill:mini?"#608170":(x<.52?"#D4F18A":"#829D8F")})}
return out;