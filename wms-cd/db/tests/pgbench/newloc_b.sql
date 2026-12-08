\set b random(0, 2)
SELECT stress.mv(stress.pool_recent(:b), stress.face(), 1);
