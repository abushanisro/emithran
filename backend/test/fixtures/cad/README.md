Small real STEP files for `cad-uploads.e2e-spec.ts`, written with OpenCascade (pythonocc 7.7.2), not hand-edited.

- `nested-assembly.step`: Top = 2 x Sub + 1 Cyl; Sub = 2 x Box (10x20x30 mm) + 1 Cyl (r5 x 40 mm). Two distinct part definitions.
- `plate.step`: a 40 x 30 x 3 mm block named Plate. `pin.step`: a cylinder r4 x 25 mm named Pin.
- `frame-as-bodies.step`: one product named Frame, a 10 x 20 x 30 mm box with three loose 1 x 1 mm surfaces beside it. The solid
  and the surfaces are representations of their own, related to the product's representation, as some CAD systems export a
  sheet-metal part. OpenCascade's writer cannot write that form, so this one file is its output rewritten by
  `write_as_bodies` in `cad-engine/test/conftest.py` (pythonocc 7.8.1). A reader must take it as ONE part made of the box.
- `assembly-with-spec.step`: Top = 1 Box (10 x 20 x 30 mm) + 1 Spec. Spec is a product with no shape, a placement and nothing else,
  as NX writes a specification or requirement item listed in an assembly. Written by the `assembly_with_specification` fixture in
  `cad-engine/test/conftest.py` (pythonocc 7.8.1; the header's time fixed). A reader must take Spec as a `specification` line, not a part.
