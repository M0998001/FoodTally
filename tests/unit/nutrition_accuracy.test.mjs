import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUsdaFood, parseUsdaResponse } from '../../docs/js/usda.js';
import { makeEntry, entryNutrients, sumNutrients, itemFromEntry } from '../../docs/js/nutrition.js';
import { normalizeEntry } from '../../docs/js/store.js';
const record = {fdcId: 123, description: 'Sample', dataType: 'Branded', gtinUpc:'00012345678901', servingSize: 200, servingSizeUnit:'ml', foodNutrients:[
 {nutrientId:1008, unitName:'kcal', value:50}, {nutrientId:1003, unitName:'mg', value:1500},
 {nutrientId:1093, unitName:'g', value:0.25}, {nutrientId:1235, unitName:'g', value:2},
 {nutrientId:1114, unitName:'mcg', value:1.25}, {nutrientId:1087, unitName:'IU', value:10},
 {nutrientId:1079, unitName:'g', value:' '}, null, {nutrientId:1004, unitName:'g', value:-2}
]};
test('USDA converts compatible units, rejects invalid ones and retains source', () => {
 const item=parseUsdaFood(record);
 assert.equal(item.n.kcal,100); assert.equal(item.n.protein,3); assert.equal(item.n.sodium,500);
 assert.equal(item.n.addedSugar,4); assert.equal(item.n.vitD,2.5);
 assert.equal(item.n.calcium,undefined); assert.equal(item.n.fiber,undefined); assert.equal(item.n.fat,undefined);
 const entry=normalizeEntry(makeEntry({item, qty:100, unit:'ml', meal:'lunch', date:'2026-12-10'}));
 assert.equal(entryNutrients(entry).sodium,250);
 assert.equal(itemFromEntry(entry).provenance.gtin,record.gtinUpc);
 assert.equal(sumNutrients([entryNutrients(entry),{kcal:10}]).missing.addedSugar,1);
});
test('energy selection is independent of order; generic basis remains mass', () => {
 const item=parseUsdaFood({...record,dataType:'Foundation',foodNutrients:[
 {nutrientId:2047,unitName:'kcal',value:50},{nutrientId:2048,unitName:'kcal',value:55}]});
 assert.equal(item.n.kcal,55); assert.equal(item.servingUnit,'g');
});
test('different USDA product IDs are not collapsed', () => {
 assert.equal(parseUsdaResponse({foods:[record,{...record,fdcId:124}]}).length,2);
});
test('unknown branded serving basis is rejected', () => {
 assert.equal(parseUsdaFood({...record,servingSizeUnit:'IU'}),null);
});
