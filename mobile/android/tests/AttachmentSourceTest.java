package studio.generation.remote;

import static studio.generation.remote.AttachmentSource.*;

public class AttachmentSourceTest {
    public static void main(String[] args){
        assert from("image/*,video/*",false)==GALLERY;
        assert from("video/*, IMAGE/*",false)==GALLERY;
        assert from("image/*",false)==GALLERY;
        assert from("video/*",false)==GALLERY;
        assert from("image/*",true)==PHOTO;
        assert from("video/*",true)==MOVIE;
        assert from("audio/wav,.wav",false)==FILES;
        assert from("image/png,image/jpeg,image/webp,video/mp4,audio/wav,.wav",false)==FILES;
        assert from("image/*,audio/wav",true)==FILES;
        assert from("",false)==FILES;
        System.out.println("Android gallery, capture and Files routes passed.");
    }
}
