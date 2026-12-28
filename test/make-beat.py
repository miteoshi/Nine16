import numpy as np, wave, sys
sr=44100; dur=14.8; t=np.arange(int(sr*dur))/sr; rng=np.random.default_rng(4)
x=np.zeros((len(t),2)); bpm=130; b=60/bpm
def add(at,s,g=1,pan=0):
    i=int(at*sr); s=s[:max(0,len(t)-i)]; x[i:i+len(s),0]+=s*g*(1-max(0,pan)); x[i:i+len(s),1]+=s*g*(1+min(0,pan))
def env(n,d): return np.exp(-np.arange(n)/sr/d)
n=int(sr*.9); k=np.sin(2*np.pi*np.cumsum(45+110*env(n,.03))/sr)*env(n,.35)
n2=int(sr*.25); sn=rng.normal(size=n2)*env(n2,.06)+np.sin(2*np.pi*190*np.arange(n2)/sr)*env(n2,.05)
n3=int(sr*.05); hh=np.diff(rng.normal(size=n3+1))*env(n3,.012)
beat=0
while beat*b<dur:
    if beat%4 in(0,2.5): add(beat*b,k,.8)
    if beat%4==2: add(beat*b,sn,.4)
    if beat%.5==0: add(beat*b,hh,.13,.4 if beat%1 else -.4)
    beat+=.25
for i in range(int(dur/(b*2))+1):
    f=[220,261.6,196,174.6][i%4]; m=int(sr*b*2); tt=np.arange(m)/sr
    p=sum(np.sin(2*np.pi*f*r*tt+ph) for r,ph in((1,0),(1.5,1),(2.01,2),(1.2,.5)))*np.minimum(1,tt*8)*env(m,.9)
    add(i*b*2,p,.09)
x[int(6.3*sr):int(6.7*sr)]*=.05
x=x/np.abs(x).max()*.98
w=wave.open(sys.argv[1],'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(sr); w.writeframes((x*32767).astype('<i2').tobytes()); w.close()
