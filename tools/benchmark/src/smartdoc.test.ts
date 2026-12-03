import { expect, test } from 'bun:test'
import { parseMetadata } from './smartdoc'

// Three rows in SmartDoc's own column order; the corner values are made up.
const CSV = `bg_name,bg_id,model_name,model_id,modeltype_name,modeltype_id,model_subid,image_path,frame_index,model_width,model_height,tl_x,tl_y,bl_x,bl_y,br_x,br_y,tr_x,tr_y
background01,0,datasheet001,0,datasheet,0,0,background01/datasheet001/frame_0001.jpeg,1,2100.0,2970.0,1,2,3,4,5,6,7,8
background01,0,datasheet001,0,datasheet,0,0,background01/datasheet001/frame_0002.jpeg,2,2100.0,2970.0,1,2,3,4,5,6,7,8
background01,0,datasheet001,0,datasheet,0,0,background01/datasheet001/frame_0003.jpeg,3,2100.0,2970.0,1,2,3,4,5,6,7,8
`

test('corners come out TL, TR, BR, BL from the CSV order tl, bl, br, tr', () => {
  const [f] = parseMetadata(CSV, '/data', 1)
  expect(f?.gt).toEqual([
    { x: 1, y: 2 },
    { x: 7, y: 8 },
    { x: 5, y: 6 },
    { x: 3, y: 4 },
  ])
  expect(f?.id).toBe('background01/datasheet001/frame_0001')
  expect(f?.background).toBe('background01')
  expect(f?.path).toBe('/data/background01/datasheet001/frame_0001.jpeg')
  expect([f?.docW, f?.docH]).toEqual([2100, 2970])
})

test('every = 2 keeps frames 1, 3, 5, ...', () => {
  expect(parseMetadata(CSV, '/data', 2).map((f) => f.id)).toEqual([
    'background01/datasheet001/frame_0001',
    'background01/datasheet001/frame_0003',
  ])
  expect(parseMetadata(CSV, '/data', 1)).toHaveLength(3)
})

test('a blank number is refused, not read as 0; a corner at 0 is kept', () => {
  const blankWidth = CSV.replace(',2100.0,2970.0,1,2,', ', ,2970.0,1,2,')
  expect(() => parseMetadata(blankWidth, '/data', 1)).toThrow(
    "SmartDoc metadata: ' ' is not a number",
  )
  const zeroCorner = CSV.replace(',2970.0,1,2,', ',2970.0,0,0,')
  expect(parseMetadata(zeroCorner, '/data', 1)[0]?.gt[0]).toEqual({ x: 0, y: 0 })
})
