import {currentOfac} from '@/lib/ofac/runtime';
export async function GET(){const [tron,bitcoin]=await Promise.all([currentOfac('tron'),currentOfac('bitcoin')]);return Response.json({publishDate:tron.publishDate,tron:tron.count,bitcoin:bitcoin.count,available:tron.available&&bitcoin.available},{headers:{'Cache-Control':'public, max-age=60'}});}
