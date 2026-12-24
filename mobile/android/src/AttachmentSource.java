package studio.generation.remote;

import java.util.*;

/** The PC's attachment sheet chooses a source. Never ask the user twice. */
enum AttachmentSource {
    GALLERY, PHOTO, MOVIE, FILES;

    static AttachmentSource from(String accept,boolean capture){
        Set<String> types=new HashSet<>(Arrays.asList(accept.toLowerCase(Locale.ROOT).split("\\s*,\\s*")));
        boolean images=types.contains("image/*"),videos=types.contains("video/*");
        if(!images&&!videos||types.size()!=(images?1:0)+(videos?1:0))return FILES;
        if(capture&&images!=videos)return images?PHOTO:MOVIE;
        return GALLERY;
    }
}
