import type { FigureList } from "../items/figure-list";

/** Everyone here is from the Microsoft Rocketbox Avatar Library, Copyright (c) 2020 Microsoft, under the MIT license. */
const ROCKETBOX = { author: "Microsoft, Copyright (c) 2020", license: "MIT", url: "https://github.com/microsoft/Microsoft-Rocketbox" } as const;
const MOTIONS = { still: "Idle", walk: "Walk", run: "Jog", sprint: "Sprint", crouch: "Crouch", sit: "Sit" } as const;

/**
 * The people MutinyBIM offers by name. Their files come with it, in this
 * package's `figures` folder, and one is read only when somebody is placed
 * (`withPeople` in ../node-fs) or walked as. `tools/characters` makes the files and this data.
 */
export const PEOPLE: FigureList = {
  format: "mutinybim-figures", version: 1,
  everyday: ["people.construction-woman", "people.construction-man", "people.vest-man"],
  figures: [
    {
      id: "people.casual-woman", name: "Woman in a T-shirt and jeans",
      digest: "sha384:fe5217352d83b730353a0e2a449617fd3abb98c9772cf92b9702ed7547428839614dcce908c55d97a4193c6578053f40", bytes: 3_406_013,
      source: { title: "Woman in a T-shirt and jeans", ...ROCKETBOX }, motions: MOTIONS, lean: 1, head: "Bip01_Head", lowPoly: "low-poly.woman",
      hands: { hand: "#d39f88", finish: "skin" },
    },
    {
      id: "people.office-man", name: "Man in a blue shirt",
      digest: "sha384:df0f31e512cb24bfaaffc358194f14c960d6e80a78ed1739eacdfbe67a442f50894a6fec8238f488ec1d1128f135ae12", bytes: 3_107_157,
      source: { title: "Man in a blue shirt", ...ROCKETBOX }, motions: MOTIONS, lean: 1, head: "Bip01_Head", lowPoly: "low-poly.man",
      hands: { hand: "#bd836e", sleeve: "#8391a7", finish: "skin" },
    },
    {
      id: "people.casual-man", name: "Man in a denim jacket",
      digest: "sha384:70291c338e5fff2041e95d516d433aa38566d1a5de97714c1e2549431d8eb71d0a4d22d2c9cd8d0e21e393e387a8e54c", bytes: 3_126_648,
      source: { title: "Man in a denim jacket", ...ROCKETBOX }, motions: MOTIONS, lean: 1, head: "Bip01_Head", lowPoly: "low-poly.foreman",
      hands: { hand: "#8a5841", sleeve: "#2f323b", finish: "skin" },
    },
    {
      id: "people.construction-woman", name: "Woman in construction clothes",
      digest: "sha384:820daf709eb6d1668b8d2d0513cc4104f85f041f37f679d9c9811b5ef25a9ca37eb34e678a287d2407fe5f2024ada21e", bytes: 2_678_289,
      source: { title: "Woman in construction clothes", ...ROCKETBOX }, motions: MOTIONS, lean: 1, head: "Bip01_Head", lowPoly: "low-poly.woman",
      hands: { hand: "#48433e", sleeve: "#0d3d73", finish: "glove" },
    },
    {
      id: "people.construction-man", name: "Man in coveralls with a tool belt",
      digest: "sha384:7cd819462e6506b67f607adb059f4a550b7493892c1571168c1eeda79c18032c1fc2816ac98377397e704f8a5f1b73e3", bytes: 1_987_226,
      source: { title: "Man in coveralls with a tool belt", ...ROCKETBOX }, motions: MOTIONS, lean: 1, head: "Bip01_Head", lowPoly: "low-poly.foreman",
      hands: { hand: "#8b5841", sleeve: "#0f407b", finish: "skin" },
    },
    {
      id: "people.vest-man", name: "Man in an orange safety vest",
      digest: "sha384:9836e096c17a68b3d1fdcda4badc0f577030296a33c301d0863d771c8226d1af64a48552ad54e1ee9ac5267ae5e4c026", bytes: 1_764_852,
      source: { title: "Man in an orange safety vest", ...ROCKETBOX }, motions: MOTIONS, lean: 1, head: "Bip01_Head", lowPoly: "low-poly.man",
      hands: { hand: "#c6917d", sleeve: "#1b538a", finish: "skin" },
    },
  ],
};
