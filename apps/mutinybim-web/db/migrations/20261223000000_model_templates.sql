-- A model its owner starts new models from. It keeps its owner, shares and quota slot.
ALTER TABLE public.models ADD COLUMN is_template boolean NOT NULL DEFAULT false;
