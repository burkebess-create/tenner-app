import com.android.apksig.ApkVerifier;
public class Verify { public static void main(String[] a) throws Exception {
  ApkVerifier.Result r = new ApkVerifier.Builder(new java.io.File(a[0])).build().verify();
  System.out.println("verified=" + r.isVerified() + " v2=" + r.isVerifiedUsingV2Scheme() + " errors=" + r.getErrors()); } }
