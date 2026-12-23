package dev.sculta.mobile;

import android.media.MediaCodec;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaFormat;
import android.media.MediaMuxer;
import org.json.JSONObject;
import java.io.File;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.ArrayDeque;

/**
 * Optional Android platform AVC/AAC MP4 writer. No codec is bundled.
 * Call a Session serially from a background worker. No WebView threading or
 * document picker coupling. All output remains in a private temp file until
 * finish succeeds; close/cancel removes incomplete output.
 */
final class ProductionMediaCodec {
    private static final String AVC = MediaFormat.MIMETYPE_VIDEO_AVC;
    private static final String AAC = MediaFormat.MIMETYPE_AUDIO_AAC;
    private static final long TIMEOUT_MS = 15000;
    private static final long MAX_PENDING = 16L * 1024 * 1024;
    private static final int PLANAR = MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Planar;
    private static final int SEMIPLANAR = MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420SemiPlanar;

    private static final class Choice {
        final String name;
        final int color;
        Choice(String name, int color) { this.name = name; this.color = color; }
    }
    private static void validate(int w, int h, int n, int d, int bitrate, int rate, int channels) {
        ProductionMediaPixels.frameMicros(0, n, d);
        if (w < 2 || h < 2 || w > 3840 || h > 2160 || (w & 1) != 0 || (h & 1) != 0 ||
            bitrate < 10000 || bitrate > 80000000 || rate < 8000 || rate > 48000 || channels < 1 || channels > 2)
            throw new IllegalArgumentException("Invalid native video settings");
    }
    private static MediaFormat videoFormat(int w, int h, int n, int d, int bitrate, int color) {
        MediaFormat f = MediaFormat.createVideoFormat(AVC, w, h);
        f.setInteger(MediaFormat.KEY_COLOR_FORMAT, color);
        f.setInteger(MediaFormat.KEY_BIT_RATE, bitrate);
        f.setFloat(MediaFormat.KEY_FRAME_RATE, (float) n / d);
        f.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2);
        f.setInteger(MediaFormat.KEY_PROFILE, MediaCodecInfo.CodecProfileLevel.AVCProfileBaseline);
        f.setInteger(MediaFormat.KEY_COLOR_STANDARD, MediaFormat.COLOR_STANDARD_BT601_NTSC);
        f.setInteger(MediaFormat.KEY_COLOR_RANGE, MediaFormat.COLOR_RANGE_LIMITED);
        return f;
    }
    private static MediaFormat audioFormat(int rate, int channels, int bitrate) {
        MediaFormat f = MediaFormat.createAudioFormat(AAC, rate, channels);
        f.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC);
        f.setInteger(MediaFormat.KEY_BIT_RATE, bitrate);
        f.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 32768);
        return f;
    }
    private static Choice chooseVideo(int w, int h, int n, int d, int bitrate) {
        for (MediaCodecInfo info : new MediaCodecList(MediaCodecList.ALL_CODECS).getCodecInfos()) {
            if (!info.isEncoder()) continue;
            try {
                MediaCodecInfo.CodecCapabilities caps = info.getCapabilitiesForType(AVC);
                for (int desired : new int[]{PLANAR, SEMIPLANAR}) {
                    boolean color = false;
                    for (int c : caps.colorFormats) if (c == desired) { color = true; break; }
                    if (color && caps.isFormatSupported(videoFormat(w,h,n,d,bitrate,desired))) return new Choice(info.getName(), desired);
                }
            } catch (RuntimeException ignored) { }
        }
        // Flexible-only layouts have platform-specific plane strides; do not
        // guess NV12 from a flexible capability without a tested Image adapter.
        return null;
    }
    private static String chooseAudio(int rate, int channels, int bitrate) {
        return new MediaCodecList(MediaCodecList.ALL_CODECS).findEncoderForFormat(audioFormat(rate,channels,bitrate));
    }
    static JSONObject probe(int w, int h, int n, int d, int bitrate, boolean audio, int rate, int channels, int audioBitrate) {
        JSONObject result = new JSONObject();
        try {
            validate(w,h,n,d,bitrate,rate,channels);
            Choice v = chooseVideo(w,h,n,d,bitrate);
            String a = audio ? chooseAudio(rate,channels,audioBitrate) : null;
            boolean supported = v != null && (!audio || a != null);
            result.put("supported",supported);
            result.put("video",v != null); result.put("audio",!audio || a != null);
            result.put("videoCodec",v == null ? JSONObject.NULL : v.name);
            result.put("colorFormat",v == null ? JSONObject.NULL : v.color);
            result.put("audioCodec",a == null ? JSONObject.NULL : a);
            result.put("reason",supported ? JSONObject.NULL : v == null ? "No compatible AVC byte-buffer YUV420 encoder" : "No AAC-LC encoder");
        } catch (Exception error) {
            try { result.put("supported",false);result.put("reason",String.valueOf(error.getMessage())); } catch (Exception ignored) {}
        }
        return result;
    }

    static Session start(File directory,int width,int height,int fpsNum,int fpsDen,int bitrate,boolean includeAudio,int sampleRate,int channels,int audioBitrate,long maxBytes) throws IOException {
        validate(width,height,fpsNum,fpsDen,bitrate,sampleRate,channels);
        if (maxBytes < 1024 || maxBytes > 256L * 1024 * 1024 || audioBitrate < 16000 || audioBitrate > 320000)
            throw new IllegalArgumentException("Invalid native export budget");
        Choice video = chooseVideo(width,height,fpsNum,fpsDen,bitrate);
        String audio = includeAudio ? chooseAudio(sampleRate,channels,audioBitrate) : null;
        if (video == null || (includeAudio && audio == null)) throw new IOException("Requested Android media encoders are unavailable");
        File file = File.createTempFile("sculta-media-", ".mp4", directory);
        Session session = new Session(file,width,height,fpsNum,fpsDen,sampleRate,channels,maxBytes,video.color,includeAudio);
        try {
            session.muxer = new MediaMuxer(file.getAbsolutePath(),MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4);
            session.video = MediaCodec.createByCodecName(video.name);
            session.video.configure(videoFormat(width,height,fpsNum,fpsDen,bitrate,video.color),null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);
            session.video.start();
            if (includeAudio) {
                session.audio = MediaCodec.createByCodecName(audio);
                session.audio.configure(audioFormat(sampleRate,channels,audioBitrate),null,null,MediaCodec.CONFIGURE_FLAG_ENCODE);
                session.audio.start();
            }
            return session;
        } catch(Exception error) { session.close(); throw new IOException("Android media encoder startup failed",error); }
    }
    private static final class Pending {
        final boolean video;
        final byte[] data;
        final long pts;
        final int flags;
        Pending(boolean video, byte[] data,long pts,int flags){this.video=video;this.data=data;this.pts=pts;this.flags=flags;}
    }
    static final class Session implements AutoCloseable {
        final File file; final int w,h,n,d,rate,channels,color; final long max; final boolean includeAudio;
        MediaCodec video,audio;
        MediaMuxer muxer;
        int videoTrack=-1,audioTrack=-1,frames=0,audioFrames=0;
        boolean started=false,complete=false,closed=false,videoEos=false,audioEos=false;
        long bytes=0,pendingBytes=0,lastVideo=-1,lastAudio=-1;
        final ArrayDeque<Pending> pending=new ArrayDeque<>();
        Session(File file,int w,int h,int n,int d,int rate,int channels,long max,int color,boolean includeAudio){
            this.file=file;this.w=w;this.h=h;this.n=n;this.d=d;this.rate=rate;this.channels=channels;this.max=max;this.color=color;this.includeAudio=includeAudio;
        }
        private void active() throws IOException { if(closed || complete || Thread.currentThread().isInterrupted())throw new IOException("Native media export cancelled or closed"); }
        private long audioPts(int frames){return Math.round(frames*1000000d/rate);}
        private int waitInput(MediaCodec codec) throws IOException {
            long end=android.os.SystemClock.elapsedRealtime()+TIMEOUT_MS;
            while(true){
                active();drainBoth();
                int index=codec.dequeueInputBuffer(10000);
                if(index>=0)return index;
                if(android.os.SystemClock.elapsedRealtime()>=end)throw new IOException("Android encoder input timed out");
            }
        }
        void submitFrame(byte[] rgba,int index) throws IOException {
            active();if(index!=frames||frames>=72000)throw new IOException("Nonconsecutive frame");
            byte[] yuv=ProductionMediaPixels.rgbaToYuv420(rgba,w,h,color==SEMIPLANAR);
            int slot=waitInput(video);
            ByteBuffer buffer=video.getInputBuffer(slot);
            if(buffer==null || buffer.capacity()<yuv.length)throw new IOException("Encoder input buffer too small");
            buffer.clear();buffer.put(yuv);
            video.queueInputBuffer(slot,0,yuv.length,ProductionMediaPixels.frameMicros(index,n,d),0);frames++;
            drainBoth();
        }
        void submitAudio(byte[] pcm16le,int offsetFrames) throws IOException {
            active();if(audio==null||offsetFrames!=audioFrames||pcm16le==null||pcm16le.length==0||pcm16le.length>1024*1024||pcm16le.length%(2*channels)!=0)throw new IOException("Invalid PCM block or offset");
            int at=0;
            while(at<pcm16le.length){
                int slot=waitInput(audio);ByteBuffer buffer=audio.getInputBuffer(slot);
                if(buffer==null)throw new IOException("Audio encoder input unavailable");
                buffer.clear();int count=Math.min(pcm16le.length-at,buffer.remaining());count-=count%(2*channels);
                if(count<=0)throw new IOException("Audio input buffer too small");
                buffer.put(pcm16le,at,count);
                audio.queueInputBuffer(slot,0,count,audioPts(audioFrames),0);at+=count;audioFrames+=count/(2*channels);
                drainBoth();
            }
        }
        private void startMuxer() throws IOException {
            if(started||videoTrack<0||(includeAudio&&audioTrack<0))return;
            muxer.start();started=true;
            while(!pending.isEmpty()){Pending p=pending.removeFirst();write(p);}
            pendingBytes=0;
        }
        private void write(Pending p) throws IOException {
            long last=p.video?lastVideo:lastAudio;
            if(p.pts<0||p.pts<=last)throw new IOException("Android encoder produced reordered or duplicate timestamps");
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();info.set(0,p.data.length,p.pts,p.flags);
            muxer.writeSampleData(p.video?videoTrack:audioTrack,ByteBuffer.wrap(p.data),info);
            if(p.video)lastVideo=p.pts;else lastAudio=p.pts;
        }
        private void drain(MediaCodec codec,boolean isVideo) throws IOException {
            if(codec==null)return;
            MediaCodec.BufferInfo info=new MediaCodec.BufferInfo();
            for(int i=0;i<128;i++){
                int id=codec.dequeueOutputBuffer(info,0);
                if(id==MediaCodec.INFO_TRY_AGAIN_LATER)return;
                if(id==MediaCodec.INFO_OUTPUT_FORMAT_CHANGED){
                    if(started||(isVideo?videoTrack>=0:audioTrack>=0))throw new IOException("Encoder format changed unexpectedly");
                    int track=muxer.addTrack(codec.getOutputFormat());
                    if(isVideo)videoTrack=track;else audioTrack=track;
                    startMuxer();continue;
                }
                if(id<0)continue;
                try{
                    if(info.size>0&&(info.flags&MediaCodec.BUFFER_FLAG_CODEC_CONFIG)==0){
                        bytes+=info.size;if(bytes>max)throw new IOException("Native media exceeds output budget");
                        ByteBuffer buffer=codec.getOutputBuffer(id);
                        if(buffer==null||info.offset<0||info.size<0||info.offset+(long)info.size>buffer.capacity())throw new IOException("Invalid encoder output buffer");
                        byte[] data=new byte[info.size];buffer.position(info.offset);buffer.limit(info.offset+info.size);buffer.get(data);
                        Pending p=new Pending(isVideo,data,info.presentationTimeUs,info.flags&MediaCodec.BUFFER_FLAG_KEY_FRAME);
                        if(started)write(p);else{pendingBytes+=data.length;if(pendingBytes>MAX_PENDING)throw new IOException("Submit audio and video interleaved to keep encoder memory bounded");pending.add(p);}
                    }
                    if((info.flags&MediaCodec.BUFFER_FLAG_END_OF_STREAM)!=0){if(isVideo)videoEos=true;else audioEos=true;}
                }finally{codec.releaseOutputBuffer(id,false);}
            }
        }
        private void drainBoth() throws IOException { drain(video,true);drain(audio,false); }
        File finish() throws IOException {
            try{
                active();if(frames<1)throw new IOException("No video frames");
                if(includeAudio){
                    long expected=Math.round(ProductionMediaPixels.frameMicros(frames,n,d)*rate/1000000d);
                    if(Math.abs(audioFrames-expected)>1)throw new IOException("PCM duration does not match video timeline");
                }
                int slot=waitInput(video);video.queueInputBuffer(slot,0,0,ProductionMediaPixels.frameMicros(frames,n,d),MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                if(audio!=null){slot=waitInput(audio);audio.queueInputBuffer(slot,0,0,audioPts(audioFrames),MediaCodec.BUFFER_FLAG_END_OF_STREAM);}
                long end=android.os.SystemClock.elapsedRealtime()+TIMEOUT_MS;
                while(!videoEos||(includeAudio&&!audioEos)){
                    active();drainBoth();if(android.os.SystemClock.elapsedRealtime()>=end)throw new IOException("Android encoder output timed out");
                    try{Thread.sleep(1);}catch(InterruptedException e){Thread.currentThread().interrupt();}
                }
                if(!started||lastVideo<0||(includeAudio&&lastAudio<0))throw new IOException("Encoder produced incomplete movie");
                muxer.stop();started=false;
                muxer.release();muxer=null;
                if(file.length()<=0||file.length()>max)throw new IOException("MP4 exceeds output budget or is empty");
                complete=true;close();return file;
            }catch(Exception error){close();if(error instanceof IOException)throw (IOException)error;throw new IOException("Native MP4 encoding failed",error);}
        }
        void cancel(){close();}
        @Override public void close(){
            if(closed)return;closed=true;pending.clear();
            if(video!=null){try{video.stop();}catch(Exception ignored){}try{video.release();}catch(Exception ignored){}video=null;}
            if(audio!=null){try{audio.stop();}catch(Exception ignored){}try{audio.release();}catch(Exception ignored){}audio=null;}
            if(muxer!=null){if(started)try{muxer.stop();}catch(Exception ignored){}try{muxer.release();}catch(Exception ignored){}muxer=null;}
            if(!complete)file.delete();
        }
    }
}
