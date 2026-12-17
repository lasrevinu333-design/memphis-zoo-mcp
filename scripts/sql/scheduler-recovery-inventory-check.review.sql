-- Scheduler review 124. Check the temporary candidate after the 20 pinned inputs.
-- Run inside the private model transaction that created previous_inventory and
-- candidate_inventory. Any exception is a refusal. No durable SQL is written.
-- Values come from the local 88-signature membership and roundtrip evidence.
-- A NULL pair means positions were unmeasured. Required pairs still must exist.
-- Owner/ACL hashes describe this pinned local PostgreSQL model.
DO $scheduler_review_124$
DECLARE
  problems text;
BEGIN
  WITH measured(signature, function_sha, is_root, function_order, grant_order, grant_sha, live_acl_sha) AS (
    VALUES
      ('custodial_coverall.assert_accepted_seven_update_data(jsonb,jsonb)', '89342ee5e957acf3cd3b90828485806a4ea4d984acca8897e10ae4bb16e42142', true, 100681, 900465, '207da069b0abb39d72ea983deb9e31ba88cbfc811c8a347687e3efe4c13d0ec6', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.begin_accepted_seven_update(uuid,uuid,uuid,bigint,text,uuid,text,text)', 'df3e2889c175af8e9274aee2fc13c1bb145228abd63aa4c158f8aeecaf4005dd', true, 100682, 900466, 'ed6471b771191f8c5eef2e888f53a7b4e2c65ee1ca9eaf73eadccd77709db92d', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.custodial_native_target_source_at(text,uuid,uuid,uuid,timestamp with time zone)', 'ac4bc66d15853266048759faf9c5258b3fc63d03cbeac47526b245abd268a2b9', true, 100436, 900268, '41d2b73c1d7997189f6411799245f2762a1894c02b5bcea6142d4739f1440b7f', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.custodial_release_authority_current_grant_definition(text)', '6ea419b77106cde9611a2091e52552116607e192f961f1a88b3b591633245907', false, 100062, 1000064, '4b63bab0ad7b576454a7b710448f94d82faeb2a895736d644489595bcda1f937', '464741157d28a08dff254c1b50876463d17e650058a3ce7c4555d3a26173bb97'),
      ('public.custodial_release_canary_authority_surface()', 'cbdb6dcb7c790cd63004f2a57501eb5d490383c9d0c353168f356ba5fb434028', true, 100071, 1000073, '379e7c9cd5db175f0f2b7bde6e2f14ece9fef1338f7cc102a96dfd7d056ec76e', '464741157d28a08dff254c1b50876463d17e650058a3ce7c4555d3a26173bb97'),
      ('public.mz_enqueue_employee_lunch_coverage_pushes(timestamp with time zone)', '9d1c6bf25b81640fc2cd429a1a764e38bcadcefa2f15fe714642b83c7be03a43', true, 100192, 1000223, '547679ec9934e9865d5c4a38ea9863afc6b631bf126449218777b3ec83c5b5a1', 'ee8a83e4ad6338de92596901aa74567421f63ac60b29dcf81b616031d9be1af9'),
      ('public.static_weekly_assert_manual_roster_transition(jsonb,jsonb,jsonb)', 'd2f88ac9a55e05d9eab8deaf01df001fcc7fcde00737a220b85a155b9018b26e', true, 100609, 1000258, '5f63380fb0e32dc45579988f2618c2d0525932ebad878de2297d446b7661c8fe', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_begin_coverall_activation(uuid,uuid,uuid,bigint,text,uuid,text,text)', 'fe1494942bd728ca59698f849dc10792fc5d59ac52f2d3a1676ca245a5cb3ac6', true, 100683, 900467, '295eadeafe018013e750da94296255b84efe778d56ab4247048573218e4c2cfc', '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_begin_manual_recurring(jsonb,uuid,text,text)', 'f0bcd643d41b159890cbe6209a879c1e4925d374d7c5e38bf88002c53da1a493', false, NULL, NULL, NULL, '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_capacity_assert_projection_owner(jsonb,uuid,jsonb)', 'f37abce18e1a4bce98ca43cb917b49aed14b53b947b225b820e152d2678514de', true, 100428, 900259, '6566d41293262542d69d7a15a65c92d48b17bcfd561cb748556478dc1f93dc2c', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_coverall_activation_filtered_roster(uuid)', '8f25876128b3cdb9835ca8d6aa9747e22fe6c25e4b6d80b382dae33bb79db660', true, 100684, 900468, 'c44101f21ef49ff430b446fc6530b9debaa695836e01c916d1da3b6daf525a59', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_coverall_assert_activation_data(jsonb,jsonb)', 'dc7bac7c1230bd9b4fa56a61a375f1b7143ae8cbfba22997c80d67cd02527f0f', true, 100671, 900454, '11be19e4acd029240b86fa0e658529216d26318d2627e86b47bdb8514a89bc73', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_coverall_assert_dispatch(uuid,uuid,jsonb)', 'b9b0936e2f947ccd8af5faa9fa71fb6edd8d20ed0a4b834ba442a15858287899', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_coverall_assert_native_projection(uuid,uuid,jsonb)', 'b4527fc454229d63311147dbaa620e12a53e9aeb339e0f73af41bc4159d64eda', true, 100685, 900469, '96d7f31e79177675bef6bc8feaf0ce7efeda2d94853d76ae722bf95697397cf7', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_coverall_finalize_initial_operational(uuid,uuid,text)', '31856cd1453c7701601fe4230a2776893bf595817488f9d602503dd0a8c07454', true, 100686, 900470, 'dd33b28cedaf6e494b4d9df6260d96a235eb7798602ff64ec18dab5e7100a08d', '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_coverall_preparing_basis(uuid,uuid,uuid,date,bigint)', 'abe657957fe96b16a9a48c54f7c6281d867fae787edb8acae046a420d2580205', false, NULL, NULL, NULL, '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_digest_text(text)', '5337ef6187e2febb0668f1350092fa49de3258317ae19537317a889900a0e1c3', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_finalize_manual_recurring(uuid,uuid,text)', '76873a162e4a09e5eb3c64e4b41c5aab405756fb994828578e3b352cb08f5dd0', false, NULL, NULL, NULL, '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_list_coverall_activation_choices(uuid)', '17a85f3aed81efcf9e1f0950efc3ec1e1448d08e02da6b31b9acd2e4be74ab0f', true, 100687, 900471, 'ff6aac92ee70a1f7d6d7505ee5f9e28f58b7bfab872f9d48d5057dd85cc9bb52', '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_manual_absence_policy()', '7ba7f5bbe42b9d388ebab57be644b42db48452b3f98266a769eeebe69579bfbf', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_manual_assert_initial_employment_projection(uuid,uuid,jsonb,jsonb)', '878464d54010d02a69bdbe371d4e38c3273fd930768eb3b7eaf42bf95120e36b', true, 100672, 900455, '611ca4fcf0b729c99f673216b02e7c64891994b2416b7be4e102cfd630585dd9', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_manual_assert_native_lunch(uuid,jsonb,jsonb,uuid,date)', '584d33d75790f3dba5bfc1a1947618351dba588e778da4ef332174b5b9f3f98f', true, 100688, 900472, '271c14dc73e9cb3609bcf4b3e19081cb2d442563eb239520ddcfbbda6e5d2cb4', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_manual_assert_native_projection(uuid,uuid,jsonb)', 'b1e88173b35ddbb1b8d7be3d3f620666bef65c0825c55f65074e61694f99f0ec', true, 100673, 900456, '3a06f2772d3336e518250c60e393682bceb4ed11cb7c9564964241c7a048bd88', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_manual_assert_recurring_projection(uuid,uuid,jsonb,jsonb)', 'ed72efbee9a59b32b0784b3fd9f2b36afb849ec5399d6faffcdec5bf81a30475', true, 100674, 900457, '8cf9fbcf855ffa299c12f825155a3aa8f7a63f5307ee2a7cfd46e728dd17ad3c', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_manual_lunch_current_basis(uuid,text,text,date)', '8e9e3220ddf790d13702d7d8fe1d4196d69cd92506cb27f39e5dd950425f3b26', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_manual_period_basis(uuid,uuid,date,bigint,uuid)', '6ddda335a3747a28be81fea7e262fd3b11f224b1a46a60f85965639e69fd55cf', true, 100675, 900458, '6974153c153ada57f0747b477b1b945fd79eb621667778362149402c1a531694', '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_manual_projection_view_basis(uuid,uuid)', 'a8e7faf4e5bc06feae19d01caafe3e06ef3b45729853f13f8998ec2817c3f226', false, NULL, NULL, NULL, '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_manual_recurring_assert_payload(uuid,uuid,jsonb)', '7ba7dcd1eec4e49cf7df16de7111b97098ba9a68f7eb19dfb5e5fdad4d6a0633', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_manual_recurring_context(uuid,uuid)', 'ad9017337b8720bcc3ce3c3a7591373f11004aa4fd3f31c945709d4c55d14eee', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_manual_repeat_components(uuid,date)', '073684198bbe4d8e2fd9e8592b75d95ad835deca5f107187abd6d48b07347c12', true, 100640, 1000289, '2ea3f2dbb281a66caf9bc80fcc34d3edc72fc3aef8781927b1c8ee704d995c1d', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_pending_assert_lunch(uuid,uuid,uuid,date,jsonb,jsonb)', 'dac1ca2c1038eb4c2538bcd63cf3138c710b3225d2c3e7e435c9c4d30fada14b', true, 850021, 1000250, 'daf4642cb9e3f70e8d646c73d24e238b2591e1cfb1199375581724505649a8f4', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_read_coverall_activation_basis(uuid,uuid,bigint)', 'c34c5069a32e4bf44caa1eeb0353f08540dc7748b27c96c3c0fc1a5718e1eadf', true, 100689, 900473, '931c351111195a6a97a9983db46a5c284a12ad00a338c02e3c24c6b0a1594d8b', '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_read_manual_repeat_basis(uuid,uuid,date,bigint,uuid,text,text)', 'bb08ed96b3986a0cdd2500c2e41a53dcb38f2aabfe0e5e3d73cb9b6559a4294a', true, 100676, 900459, '12a40d26cbf78c3d3f981263a0e7c8a96d123a8868b97d461b5b82630e7a6420', '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_stage_manual_recurring(uuid,uuid,jsonb,jsonb)', '98a3c860121ff27aceddff9cddbfc8ed8a06f4a68db837b462cf1dee42a13a4c', false, NULL, NULL, NULL, '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_v10_read_staffing_command(uuid,uuid)', 'd6a89513c6049b728fc19dbe916dfa2f270c02c03e058684bf6f1492f28db2bb', true, 100249, 950080, '54959a3d4e291b11044b47d1ca7d59d9b124ef187764285966253a9108faa184', '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_v11_accept_staffing_command(uuid,text,uuid,uuid)', '56a156611b46508adb9f7d8b0edd83afd72dc75f6b9515dc1da3b97b9d494bc6', true, 100256, 950084, 'cff12bc3adf825a9af5f1ad554a3b03e4cf2aaceb8312db8882c8e61d58c9d48', '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_v27_notification_plan_at(date,uuid,uuid,uuid,bigint,uuid,text,timestamp with time zone)', '7eea43585ef43d9e272a5888bbe7820d62ecb5f4900ce8bcaf16a17cd916b61b', true, 100600, 900431, '5d6ad3e64e8f1a986651605bc58285b26bc2fd6ac30f875d28073e9643410a06', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_v3_read_manager_snapshot(date)', 'd607da6795ff9a447796b2918139e5090b40eafae22f11cc89c733be235cc3d0', true, 100296, 950137, '363ba443a22e34a7aada201ae2cbfadf2b456cd443bbae2dd9ce113d686557ee', '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_v5_read_employee_day_single_location_base(date,uuid,timestamp with time zone)', '5c2e7295434497c92659ef1e746e7130c685665761d6ef63d320235a65b2fad2', true, 100621, 1000270, '03e92bb9fab1299858aecd7155d4270384049c01c784659d29f3044da61bebc5', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_v8_assert_lunch_document(uuid,jsonb)', '6cc9a3a32bcc1456402341e99c413320d5b414f5097c34b60265ab2e48190023', true, 100188, 950010, 'bc360f9bd2e43ebecac4fffd802f2a07e1c12ea187887b426b575c8b00384f21', '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_v8_read_lunch_document(date)', '5ed1c5793d9c4cf1117cc18041f7a7e8b4fcba281246b65c736ae6b0faeeb479', true, 100190, 950012, '67f821953e3232e8f36df8ce0a820c53260f72910cb8bdbb309af81e6934f791', '82595a592b9b6bcbc0d370114de251843d69dc9863c136563d3e7a074a840fb4'),
      ('public.static_weekly_v8_vacate_roster_slot(uuid,uuid,uuid,date,text,bigint,uuid,text)', '43364601b883b367191730f993a67f067c584992973b66972dd20a2312562c20', true, 100197, 950017, 'aaf5aa4150d9c201ef0995a2608389371f697ccbb78f71f99da01c1368e517c6', '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.custodial_native_lunch_spoken_body(uuid,text,text,uuid,text)', '10f087fa2ec0e550a87385048bbf32bea317de427745d39ffd00c370ba78315a', true, 100504, 900334, '8ecb6b3460071c0e63fa3c23a30fd29ef4f5202b91f5cd5df1448f285f652ff0', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.custodial_native_lunch_live(uuid,jsonb,timestamp with time zone)', 'b5dcc40ec89c23a174f813084cc2c7e4d5f45d3e87209533073709c10215b66e', true, 100456, 900293, '612966d58e4af1d48af7a7a212c48873fc7f82a813baa480e30cbe5a9f88d158', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_digest_jsonb(jsonb)', 'd79f3cd98da6d3d2d32c979d371488d28632a55d7f8bf85643bb042c54960711', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_reject_update_delete()', 'a2003896fb895faef647069bac964b100ef0391baca79633f423fac7baff9970', false, 100147, 1000176, '413169538780a0c04075bc0a885f969ea4135fbce806180ed0ab0b30f87f9970', 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.lunch_validator_fingerprint()', '0d34dffb4008be8a82988898d35e85c2f7057ad676f6f0673cea231c1f4a8f8a', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_dr.guard_application_mutation()', 'c951e5a94562536ef46ccd3bfc4c3dfc6df2a526f3fa75891604ca625cd7c8b7', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_v26_read_original_delivery_outcome(uuid,text,uuid,uuid,uuid,bigint)', 'a41bf8933e17d68bdad1e114db52ebcabb2282a05d95a66e4a75d88e33bfa105', true, 100596, 950213, '3d7d842c10594b00e326c83a629d132e5349fe30ac6b257d12d89f690e69b00e', 'ee8a83e4ad6338de92596901aa74567421f63ac60b29dcf81b616031d9be1af9'),
      ('custodial_coverall.absence_alert_acceptance_hooks(boolean)', '9fc68544e65593042cfa2e160d8b3b125f9b5868ef162fe802e13b4c042a586d', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.absence_alert_before(date[],date,date)', 'ef6dc2830c0ee32a5d136fd1e61a4c5239d1342aa891f3496461e28765f64746', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.absence_alert_day(date)', 'b2a2822bbf7170a158b4d0a5978f59b33ff895c9e6d7fa04be39d3ccaf331b39', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.absence_alert_day_facts(date,jsonb,jsonb,jsonb,jsonb)', '31df037b99770d193c6e1721f29c246ed1dae5fda8ac0e2351e2825c37f3334f', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.absence_alert_due(date,uuid,timestamp with time zone,bigint)', '3595345d3c1309cf7cd022f1967741298fb5924155b3c84a95aff7e03dfde95e', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.absence_alert_record(uuid,bigint,date,date,jsonb,jsonb)', '21d08320a1d31b9e51f4383005c322aa08447a5b7a93810168b610ee0b36f6fe', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.assert_dated_capacity_occurrence(jsonb,uuid,jsonb,jsonb)', '2c6fa0effa0bb0248e4856b4fe1aa5766390268834382375854861117cb47528', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.assert_dated_staffing_baseline(uuid,uuid,jsonb,jsonb)', '8044972746f6d9616a137f733f4dc4a5db8f1d6edb55a91b7157f82c8440af0c', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.assert_dated_staffing_command(jsonb)', '64c9ee25e5f7c2be90b9db77c89aa4533d570115a71379cab1c3bedef2ba4ed0', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.assert_dated_staffing_lunch(uuid,jsonb,jsonb,uuid,date)', 'cb810832db0872a29847a08ba8b4c1a7dffaf472ba857740d38698502bcb7407', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.assert_dated_staffing_overlay(uuid,jsonb,jsonb,jsonb,jsonb,jsonb)', '1f3e118766143be05a167d8ccf0556a5ba1a66c390fa41219694d896f5563ee7', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.assert_dated_staffing_projection(uuid,uuid,jsonb,jsonb)', '0297a9c7aa9875d4eb66c093b44e9c64bf12d29f3245495614f64680de0617ca', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.assert_pending_dated_staffing(uuid,uuid,jsonb)', 'bef26dd6e07fdef1d9249f2b161a41c69fb2b9671e0dedb72bd2e217bf3b19cf', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.assert_pending_dated_staffing_protected_work(uuid,date,jsonb,jsonb)', '89bd2b46e0049352fbcd9a991daf9a3fc92efbe652c505d4c6b2bf90ef445e06', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.begin_dated_staffing(jsonb,uuid,text,text)', 'c69016097c39087f84a374f52383d62bea9727667ffbe15026fa87cba876a18d', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.dated_staffing_baseline_context(uuid,uuid)', '5a34659a70aef5ff891afaec1933de0dad4e9a1a48b7342b43a0b8afcceae844', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.dated_staffing_capacity(jsonb,jsonb)', 'a43964a01fab74e0086200f70371e929b2732fbe8c4ca4807db831f0b10def78', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.dated_staffing_lunch_fingerprint()', 'fca1db8988640c7ab2701c40ba27a0c26d94af743b9943fc49eb3b5691d0fb00', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.dated_staffing_lunch_policy(jsonb)', '465e190adfc0726915dbfeb4b49bc442ddec5ef395674eea0e582e42fb5d7610', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.dated_staffing_operations(uuid,date)', '9cc27a2f4f759ec1b9d8f0697e6cb509b6bbae3b14366b9d6728076057b8cbef', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.dated_staffing_permission(jsonb)', '63d3e3d550f8f4122e376f2d7552f9068fac75eb8e1077ed310a3c3f06977fc6', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.materialize_dated_staffing_lunch(uuid,jsonb,uuid)', '80bccf89277c167c842d68068d1cc35cbec15eef68a578b3755ff62dfe514ce4', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.require_current_staffing_lunch_proof(uuid,jsonb)', '05fcf426c1ecfdc83c67d54d00a8740c6f076599070f7cf63854f0878d861312', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.stage_dated_staffing(uuid,uuid,jsonb,jsonb)', '5b8bf0633b0e352364a089c48de73456fdceb00ae5862f06bade82cf80797874', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.teton_reminder_source_work(jsonb,date,text,uuid,jsonb)', '7c9ef59617ceb9de4a67db63330ef92e7e3a976f98fb5aca664faeb1366c5880', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.teton_weekly_view_items(jsonb,date,jsonb)', '49f4e8040a707f525e50d4b2f457c6358670d6fcb9c83a04f2da29b9a201870f', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.with_dated_staffing_snapshot(jsonb)', 'ca06ecc6189901fce901e32ee5552cea7dc50560176c14b9b900aa5cb47b8169', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.with_hospital_monday_reminder(jsonb)', '0626324e85c376024023fc28a4f9d5ae97550143fbe06810f1570d871b0421ed', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('custodial_coverall.with_weekly_teton_reminder(jsonb)', 'aaff3ade3205e1b9e204e0802e307adb074b9f8a4d12287b0d3cfe54781160b8', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.app_apply_schedule_command(text,jsonb)', 'b188ed1e30ccafe7eec40797cad38b9a7ebca7000023635c2fcf11f8b8230c0e', false, NULL, NULL, NULL, 'ee8a83e4ad6338de92596901aa74567421f63ac60b29dcf81b616031d9be1af9'),
      ('public.custodial_native_schedule_source_requests_at(timestamp with time zone)', 'fbc1c438dffea44e63b884fa519e74f04e7deb488b63742fdf8b6651ea7dd14a', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.custodial_native_schedule_window_source_at(uuid,uuid,uuid,timestamp with time zone)', 'af19fb6201ff72748b8d41737c826d594317a43287e64575f3ae04bbaa3ff378', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_approved_dated_effective_work(uuid,date,jsonb)', 'ff06a057fe811c6d0c3f34c01f627d3a50838855b585ff0859c0059709e367cc', true, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_coverall_accept_companion(uuid,uuid,bigint)', '69c55c59db9d95e7b2f33794e1254f636a7f3666fd33579ad4e4e805e000dc5f', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_coverall_assert_retained_day(uuid,uuid,jsonb,uuid)', '5f907fa296e0fdd8cccea0fcff9971ab31a936866d541a4657a6e61c8947556d', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_manual_assert_lunch_lineage(jsonb,jsonb,uuid,date)', 'fac6e58c83148ad0824991ac59327275b2c8c47cd0c11e3867e9367d5b012a7b', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_pending_effective_work(uuid,date,uuid,date,jsonb)', '40c057e4f9b503e6f70ae8fa8ed671e5bf2709f4bac93d296f2e500559d3952b', true, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f'),
      ('public.static_weekly_prepare_coverall_choice(jsonb,uuid,text,text)', 'd30b36db77e51823d3222640478d962ecb3c4535858dbf8925b40018a035f771', false, NULL, NULL, NULL, '5793ce3c223e8388fbe4dd9b86d8e321afe5eb31524efd5af640cb72ae5c9137'),
      ('public.static_weekly_v2_apply_exception(text,date,time without time zone,time without time zone,uuid,uuid,text,jsonb,bigint,uuid,text,text,uuid)', '3c8b7602b0ef7057993991f836657cda8e619a8f36503747df2ab6cf6f9bf949', false, NULL, NULL, NULL, 'ede4c998620a7c7c33ea88906ccc94be5aea1af4ff6b248ced0d50edb455d29f')
  ), targets AS (
    SELECT *, to_regprocedure(signature) AS routine_oid FROM measured
  ), roots AS (
    SELECT to_regprocedure(object_identity) AS routine_oid
    FROM public.custodial_release_canary_authority_surface()
    WHERE object_kind = 'function'
  ), inventory AS (
    SELECT true AS candidate, i.* FROM pg_temp.candidate_inventory i
    UNION ALL
    SELECT false, i.* FROM pg_temp.previous_inventory i
  ), saved AS (
    SELECT i.*, split_part(qualified.signature, '(', 1) AS routine_name,
      to_regprocedure(qualified.signature) AS routine_oid
    FROM inventory i
    CROSS JOIN LATERAL (
      SELECT CASE WHEN position('.' IN split_part(i.object_identity, '(', 1)) > 0 THEN i.object_identity
        ELSE 'public.' || i.object_identity END AS signature
    ) qualified
    WHERE i.object_kind IN ('function', 'grant') AND position('(' IN i.object_identity) > 0
  ), checked AS (
    SELECT t.signature,
      ARRAY_REMOVE(ARRAY[
        CASE WHEN t.routine_oid IS NULL
          OR encode(sha256(convert_to(pg_get_functiondef(t.routine_oid), 'UTF8')), 'hex')
             IS DISTINCT FROM t.function_sha THEN 'live definition' END,
        CASE WHEN encode(sha256(convert_to((SELECT jsonb_build_array(pg_get_userbyid(p.proowner), p.proacl)::text
                FROM pg_proc p WHERE p.oid = t.routine_oid), 'UTF8')), 'hex')
             IS DISTINCT FROM t.live_acl_sha THEN 'live owner/ACL' END,
        CASE WHEN (SELECT count(*) FROM roots r WHERE r.routine_oid = t.routine_oid)
             <> t.is_root::int THEN 'canary membership' END,
        CASE WHEN (t.is_root OR t.function_order IS NOT NULL OR rows.total > 0
          OR EXISTS (SELECT FROM saved s WHERE NOT s.candidate AND s.routine_oid = t.routine_oid))
          AND (rows.functions <> 1 OR rows.grants <> 1) THEN 'missing or duplicate function/grant' END,
        CASE WHEN EXISTS (SELECT FROM saved s WHERE s.routine_oid IS NULL
          AND s.routine_name = split_part(t.signature, '(', 1)) THEN 'unresolved stored identity' END,
        CASE WHEN NOT rows.valid THEN 'stored definition, ACL, or restore position' END
      ], NULL) AS faults
    FROM targets t
    CROSS JOIN LATERAL (
      SELECT count(*) AS total, count(*) FILTER (WHERE s.object_kind = 'function') AS functions,
        count(*) FILTER (WHERE s.object_kind = 'grant') AS grants,
        coalesce(bool_and((
          s.definition_sha256 IS NOT DISTINCT FROM encode(sha256(convert_to(s.definition_sql, 'UTF8')), 'hex')
          AND (SELECT count(*) FROM pg_temp.candidate_inventory p WHERE p.restore_order = s.restore_order) = 1
          AND EXISTS (
            SELECT FROM pg_temp.previous_inventory p
            WHERE p.inventory_id = s.inventory_id AND p.restore_order = s.restore_order
              AND p.object_kind = s.object_kind AND p.object_identity = s.object_identity
          )
          AND CASE s.object_kind
            WHEN 'function' THEN s.definition_sha256 = t.function_sha
              AND (t.function_order IS NULL OR s.restore_order = t.function_order)
            WHEN 'grant' THEN s.definition_sql IS NOT DISTINCT FROM
                public.custodial_release_authority_current_grant_definition(s.object_identity)
              AND (t.grant_order IS NULL OR
                (s.restore_order = t.grant_order AND s.definition_sha256 = t.grant_sha))
          END
        ) IS TRUE), true) AS valid
      FROM saved s WHERE s.candidate AND s.routine_oid = t.routine_oid
    ) rows
  )
  SELECT string_agg(signature || ' [' || array_to_string(faults, ', ') || ']', '; ' ORDER BY signature)
    INTO problems FROM checked WHERE cardinality(faults) > 0;
  IF problems IS NOT NULL THEN
    RAISE EXCEPTION 'Scheduler recovery membership mismatch: %', problems;
  END IF;

  -- The two latest fences and the existing lunch-proof fence must all be active.
  IF EXISTS (
    SELECT FROM (VALUES
      ('dated_staffing_baselines', 'custodial_disaster_restore_mutation_fence'),
      ('absence_alert_observations', 'custodial_disaster_restore_mutation_fence'),
      ('dated_staffing_lunch_proofs', 'restore_fence')
    ) AS expected(relation_name, fence_name)
    LEFT JOIN pg_class c ON c.oid = to_regclass('custodial_coverall.' || expected.relation_name)
    WHERE c.relrowsecurity IS DISTINCT FROM true
      OR (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid = c.oid AND NOT t.tgisinternal) <> 2
      OR NOT EXISTS (
        SELECT FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = expected.fence_name
          AND NOT t.tgisinternal AND t.tgenabled = 'A' AND t.tgtype = 62
          AND t.tgfoid = 'custodial_dr.guard_application_mutation()'::regprocedure
          AND t.tgqual IS NULL AND t.tgnargs = 0 AND t.tgattr::text = ''
      )
      OR NOT EXISTS (
        SELECT FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = 'immutable'
          AND NOT t.tgisinternal AND t.tgenabled = 'A' AND t.tgtype = 27
          AND t.tgfoid = 'public.static_weekly_reject_update_delete()'::regprocedure
          AND t.tgqual IS NULL AND t.tgnargs = 0 AND t.tgattr::text = ''
      )
      OR EXISTS (
        SELECT FROM pg_roles r
        WHERE r.rolname IN ('anon', 'authenticated', 'service_role', 'static_weekly_control_plane',
          'static_weekly_release_operator', 'custodial_application_reader')
          AND has_table_privilege(r.oid, c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
      )
  ) THEN
    RAISE EXCEPTION 'Scheduler recovery mutation fence mismatch';
  END IF;
END
$scheduler_review_124$;
