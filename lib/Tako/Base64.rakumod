use nqp;

#| Base64 for chat attachments (api.md §10.2): files travel as base64 in the
#| JSON body and go to Claude as base64 image and document blocks. No module
#| and no shell tool: the loops use nqp ops on the native buffers, as
#| JSON::Fast does: 5 MiB decode in ~0.9 s and encode in ~0.25 s, against
#| ~2.5 s each with Raku-level indexing (measured 2026-11-26).
unit module Tako::Base64;

my constant ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
my int @ENC = ALPHABET.encode('ascii').list;
#| A byte's digit value; -1 for whitespace, -2 for `=`, -3 for anything else.
my int @DEC = (-3 xx 256);
@DEC[@ENC[$_]] = $_ for ^64;
@DEC['-'.ord] = 62; @DEC['_'.ord] = 63;    # the URL-safe alphabet as well
@DEC[$_] = -1 for 9, 10, 13, 32;
@DEC['='.ord] = -2;

sub encode-base64(Blob $bytes --> Str) is export {
    my int $n = $bytes.elems;
    my $out := buf8.allocate((($n + 2) div 3) * 4);
    my int $i = 0;
    my int $o = 0;
    my int $full = $n - $n % 3;
    while $i < $full {
        my int $v = nqp::bitor_i(nqp::bitor_i(nqp::bitshiftl_i(nqp::atpos_u($bytes, $i), 16),
                                              nqp::bitshiftl_i(nqp::atpos_u($bytes, $i + 1), 8)),
                                 nqp::atpos_u($bytes, $i + 2));
        nqp::bindpos_i($out, $o,     nqp::atpos_i(@ENC, nqp::bitshiftr_i($v, 18)));
        nqp::bindpos_i($out, $o + 1, nqp::atpos_i(@ENC, nqp::bitand_i(nqp::bitshiftr_i($v, 12), 63)));
        nqp::bindpos_i($out, $o + 2, nqp::atpos_i(@ENC, nqp::bitand_i(nqp::bitshiftr_i($v, 6), 63)));
        nqp::bindpos_i($out, $o + 3, nqp::atpos_i(@ENC, nqp::bitand_i($v, 63)));
        $i = $i + 3;
        $o = $o + 4;
    }
    if $n - $i {                    # one or two bytes left: `==` or `=`
        my int $v = $bytes[$i] +< 16;
        $v = $v +| ($bytes[$i + 1] +< 8) if $n - $i == 2;
        my @last = @ENC[$v +> 18], @ENC[($v +> 12) +& 63],
                   ($n - $i == 2 ?? @ENC[($v +> 6) +& 63] !! 61), 61;
        nqp::bindpos_i($out, $o + $_, @last[$_]) for ^4;
    }
    $out.decode('ascii')
}

#| The bytes of a base64 text; whitespace is ignored, padding optional.
#| Fails on any other character, on text after the padding, on more than
#| two `=`, and on a lone last digit (it cannot make a byte).
sub decode-base64(Str $text --> Blob) is export {
    my $in := $text.encode('latin-1', :replacement<?>);   # '?' is no digit either
    my int $n = $in.elems;
    my $out := buf8.allocate(($n * 3) div 4 + 3);
    my int $acc = 0;
    my int $bits = 0;
    my int $o = 0;
    my int $i = 0;
    while $i < $n {
        my int $d = nqp::atpos_i(@DEC, nqp::atpos_u($in, $i));
        if $d >= 0 {
            $acc = nqp::bitand_i(nqp::bitor_i(nqp::bitshiftl_i($acc, 6), $d), 0xFFFFFF);
            $bits = $bits + 6;
            if $bits >= 8 {
                $bits = $bits - 8;
                nqp::bindpos_i($out, $o, nqp::bitand_i(nqp::bitshiftr_i($acc, $bits), 255));
                $o = $o + 1;
            }
        }
        elsif $d == -2 { last }
        elsif $d == -3 { return fail "Not base64: character {$in[$i].chr.raku} at $i" }
        $i = $i + 1;
    }
    # The padding: only `=` and whitespace may follow, at most two `=`.
    my int $pads = 0;
    while $i < $n {
        my int $d = @DEC[$in[$i]];
        if $d == -2 { $pads = $pads + 1 }
        elsif $d != -1 { return fail "Not base64: {$in[$i].chr.raku} after the padding at $i" }
        $i = $i + 1;
    }
    return fail 'Not base64: more than two "=" at the end' if $pads > 2;
    return fail 'Not base64: the last group has a single digit' if $bits == 6;     # 6 bits left: one digit
    $out.subbuf(0, $o)
}
