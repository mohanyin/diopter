/**
 * GLSL for the reflection overlay (02-core §6.5), ported from explorations/reflection/src/shaders.ts with the
 * lens geometry read from the LUT texture instead of computed analytically. Kept compact: it ships in the bundle.
 *
 * Uniforms (packed by overlay-pack.ts):
 *   T     LUT, n × 2 RGBA float: [θ, tir, ring distance mm, trapped weight], [back dir r, back weight rgb]
 *   G     (canvas half size px, px per mm, lens radius mm, n)
 *   M     (F0, quality 0 low / 1 medium / 2 high, unused, sin(horizon))
 *   P     lens centre, world mm (positional lights)
 *   E[3]  ceiling, walls, floor radiance (veil applied)
 *   L[20] four lights × five vec4s
 *   W     wear: scratches 0…1, dust 0…1, dust brightness (the light a speck scatters, relative to page white)
 *
 * Per pixel: front reflection env(reflect(V, N)) × Schlick; medium+: TIR ring (back reflection inside the TIR
 * zone, plus the trapped-light fallback), ring glints and rim supersampling (4 radial taps where θ changes
 * fast); high: the back reflection everywhere. Wear on top (all qualities): hairline scratches, random segments
 * fixed to the lens in 4 mm cells, which light up when a light lies in the plane across them (a scratch reflects
 * a fan of directions perpendicular to itself), and dust specks in 1.2 mm cells lit by everything around. Then a
 * linear-with-shoulder tone curve and sRGB encoding.
 * The ceiling/walls edge sits at a fixed 35° elevation (sin = .574).
 */

export const VS = `#version 300 es
void main(){gl_Position=vec4(vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.,0,1);}`;

export const FS = `#version 300 es
precision highp float;
uniform highp sampler2D T;
uniform vec4 G,M,L[20];
uniform vec3 P,E[3],W;
out vec4 o;
float px,fp;
vec4 lu(float r,float y){return texture(T,vec2((clamp(r,0.,G.z)/G.z*(G.w-1.)+.5)/G.w,y));}
float ss(float w,float x){return 1.-smoothstep(-.5*w,.5*w,x);}
float bx(vec2 p,vec2 b){vec2 d=abs(p)-b;return length(max(d,0.))+min(max(d.x,d.y),0.);}
vec3 lt(int i,vec3 X,vec3 d){
vec4 a=L[i],b=L[i+1],c=L[i+2],s=L[i+4];
float k=dot(d,a.xyz),t,m,r;
if(a.w<.5||k<1e-3)return vec3(0);
vec3 u=b.xyz,v=cross(a.xyz,u);
vec2 p,h=s.xy;
if(b.w>.5){t=dot(c.xyz-X,a.xyz)/k;if(t<=0.)return vec3(0);vec3 Y=X+t*d-c.xyz;p=vec2(dot(Y,u),dot(Y,v));}
else{t=1e3/k;p=t*vec2(dot(d,u),dot(d,v));}
float w=max(fp*t/max(k,.15)+c.w,1e-3);
r=length(p);
if(a.w<1.5){float e=.1*min(h.x,h.y);vec2 q=p/h;m=ss(w,bx(p,h-e)-e)*(1.-.55*min(dot(q,q)*.5,1.));}
else if(a.w<2.5){vec2 g=h*vec2(1,.667),l=abs(fract((p+h)/g+.5)-.5)*g;m=ss(w,bx(p,h))*(1.-.96*ss(w,min(l.x,l.y)-.03*(h.x+h.y)))*(.85+.15*clamp(p.y/h.y,-1.,1.));}
else if(a.w<3.5)m=ss(w,max(r-h.x,h.x*s.z-r));
else{float e=h.x*h.x+.25*w*w;m=mix(ss(w,r-h.x),h.x*h.x/e*exp(-r*r/e),smoothstep(.5*h.x,2.*h.x,w));}
return L[i+3].rgb*m;
}
vec3 env(vec3 X,vec3 d){
float z=d.z-M.w;
vec3 c=z<0.?mix(E[1]*.7,E[2],smoothstep(0.,.12+fp,-z)):mix(E[1]*(.8+.4*min(z/.574,1.))*(.85+.15*dot(d.xy,vec2(.54,.84))),E[0]*(.8+.2*d.z),smoothstep(.554-fp,.594+fp,d.z));
for(int i=0;i<20;i+=5)c+=lt(i,X,d);
return c;
}
float hs(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 wr(vec2 p){
vec3 c=vec3(0);
float s=0.,d=0.;
vec2 t=vec2(1,0),g=floor(p/4.),k,u,q;
for(int i=-1;i<2;i++)for(int j=-1;j<2;j++){
k=g+vec2(i,j);
if(hs(k)<W.x){
float a=6.283*hs(k+1.3),l=1.+5.*hs(k+5.9),e;
u=vec2(cos(a),sin(a));q=p-(k+vec2(hs(k+7.1),hs(k+3.7)))*4.;
e=clamp(dot(q,u),-l,l);
a=(1.-smoothstep(0.,px,length(q-e*u)))*(1.-e*e/(l*l))*(.4+.6*hs(k+2.2));
if(a>s){s=a;t=u;}
}
k=floor(p/1.2)+vec2(i,j);
if(hs(k+9.)<.15*W.y)d=max(d,(.15+.85*pow(hs(k+8.),3.))*(1.-smoothstep(0.,px,length(p-(k+vec2(hs(k+2.),hs(k+4.)))*1.2)-.02-.1*pow(hs(k+6.),3.))));
}
if(s>0.){
vec2 n=vec2(-t.y,t.x);
for(int i=0;i<20;i+=5)if(L[i].w>.5)c+=L[i+3].rgb*pow(abs(dot(normalize(L[i].xy+1e-6),n)),24.)*.004;
c=s*(c+.05*E[0]);
}
return c+d*W.z;
}
vec3 tp(float r,vec2 h,vec3 X,bool bk){
vec4 a=lu(r,.25);
float c=cos(a.x),k=1.-c,f=fp,g;
vec3 y=(M.x+(1.-M.x)*k*k*k*k*k)*env(X,vec3(-sin(2.*a.x)*h,cos(2.*a.x)));
if(M.y>.5){
vec4 b=lu(r,.75);
vec3 w=b.yzw*(bk?1.:a.y);
fp=2.*f;
if(w.g>1e-4)y+=w*env(X,vec3(b.x*h,sqrt(max(1.-b.x*b.x,0.))));
if(a.w>1e-4)y+=a.w*env(X,normalize(vec3(h,.1)));
g=min(1.,.03/px)*clamp(1.-(a.z-.015)/px,0.,1.);
fp=.3;
if(g>0.)y+=g*.1*(env(X,vec3(.77*h,.64))+env(X,vec3(-.94*h,.34)));
fp=f;
}
return y;
}
void main(){
px=1./G.y;
vec2 xy=(gl_FragCoord.xy-G.x)*px;
float r=length(xy),R=G.z,d=abs(lu(r+.5*px,.25).x-lu(r-.5*px,.25).x);
vec2 h=r>0.?xy/r:vec2(1,0);
vec3 X=P+vec3(xy,0),c=vec3(0);
bool q=M.y>.5;
fp=2.*d+.003;
if(r<R+px){
if(q&&(d>.03||r>R-px||lu(r,.25).z<px)){
fp*=.25;
for(int i=0;i<4;i++){float s=r+(float(i)-1.5)*.25*px;if(s<=R)c+=tp(s,h,X,M.y>1.5);}
c*=.25;
}else c=tp(min(r,R-.5*px),h,X,q&&M.y>1.5)*clamp((R-r)/px+.5,0.,1.);
if(W.x+W.y>0.&&r<R)c+=wr(xy);
}
c=clamp(mix(c,.6+.4*(1.-exp((.6-c)/.4)),step(.6,c)),0.,1.);
o=vec4(mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c)),1);
}`;
